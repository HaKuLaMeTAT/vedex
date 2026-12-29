//! The core's one operating system watcher. Every `notify` watcher is a thread of its own, and on
//! Windows one that wakes ten times a second, so all watches share one, and there is none while
//! nothing is watched.

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, RwLock,
    },
};

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};

type Handler = Arc<dyn Fn(&notify::Result<Event>) + Send + Sync>;

#[derive(Clone, Default)]
pub(crate) struct Watches(Arc<Shared>);

#[derive(Default)]
struct Shared {
    /// Held while the watcher thread is asked to add a watch, so that thread never takes it.
    os: Mutex<Os>,
    routes: Arc<RwLock<Vec<Route>>>,
    next: AtomicU64,
}

#[derive(Default)]
struct Os {
    watcher: Option<RecommendedWatcher>,
    roots: HashMap<PathBuf, RecursiveMode>,
}

struct Route {
    owner: u64,
    root: PathBuf,
    /// The root with links resolved, which is how macOS reports events.
    real: Option<PathBuf>,
    mode: RecursiveMode,
    handler: Handler,
}

impl Route {
    fn covers(&self, path: &Path) -> bool {
        std::iter::once(&self.root)
            .chain(&self.real)
            .any(|root| match self.mode {
                RecursiveMode::Recursive => path.starts_with(root),
                RecursiveMode::NonRecursive => path == root || path.parent() == Some(root),
            })
    }
}

/// One user of the shared watcher. Its watches end when it is dropped.
pub(crate) struct Subscription {
    watches: Watches,
    owner: u64,
    handler: Handler,
}

impl Watches {
    pub(crate) fn subscribe(
        &self,
        handler: impl Fn(&notify::Result<Event>) + Send + Sync + 'static,
    ) -> Subscription {
        Subscription {
            watches: self.clone(),
            owner: self.0.next.fetch_add(1, Ordering::Relaxed),
            handler: Arc::new(handler),
        }
    }

    fn start(&self) -> notify::Result<RecommendedWatcher> {
        let routes = self.0.routes.clone();
        notify::recommended_watcher(move |event| deliver(&routes, &event))
    }

    /// Watches `root` afresh, or ends its watch when no route needs it any more.
    fn renew(&self, os: &mut Os, root: &Path) -> notify::Result<()> {
        if os.roots.remove(root).is_some() {
            if let Some(watcher) = &mut os.watcher {
                let _ = watcher.unwatch(root);
            }
        }
        let mode = self
            .0
            .routes
            .read()
            .unwrap()
            .iter()
            .filter(|route| route.root == root)
            .map(|route| route.mode)
            .reduce(|one, other| match one {
                RecursiveMode::Recursive => one,
                RecursiveMode::NonRecursive => other,
            });
        let Some(mode) = mode else { return Ok(()) };
        let watcher = match &mut os.watcher {
            Some(watcher) => watcher,
            None => os.watcher.insert(self.start()?),
        };
        watcher.watch(root, mode)?;
        os.roots.insert(root.to_owned(), mode);
        Ok(())
    }

    fn release(&self, os: &mut Os, root: &Path) {
        if !self
            .0
            .routes
            .read()
            .unwrap()
            .iter()
            .any(|route| route.root == root)
        {
            let _ = self.renew(os, root);
            // inotify keeps one kernel watch per folder, so ending a watch also takes the folders
            // an overlapping one shares with it.
            if cfg!(target_os = "linux") {
                let overlapping: Vec<_> = os
                    .roots
                    .keys()
                    .filter(|other| other.starts_with(root) || root.starts_with(other))
                    .cloned()
                    .collect();
                for other in overlapping {
                    let _ = self.renew(os, &other);
                }
            }
        }
        if os.roots.is_empty() {
            os.watcher = None;
        }
    }
}

fn deliver(routes: &RwLock<Vec<Route>>, event: &notify::Result<Event>) {
    let paths = match event {
        Ok(event) => &event.paths,
        Err(error) => &error.paths,
    };
    let mut told = Vec::new();
    for route in routes.read().unwrap().iter() {
        // An error or a lost-events notice without a path concerns every watch.
        if !told.contains(&route.owner)
            && (paths.is_empty() || paths.iter().any(|path| route.covers(path)))
        {
            told.push(route.owner);
            (route.handler)(event);
        }
    }
}

impl Subscription {
    /// Watches `path`, anew if it was watched already: a folder deleted and created again needs
    /// that.
    pub(crate) fn watch(&mut self, path: &Path, mode: RecursiveMode) -> notify::Result<()> {
        let watches = &self.watches;
        let mut os = watches.0.os.lock().unwrap();
        {
            let mut routes = watches.0.routes.write().unwrap();
            routes.retain(|route| route.owner != self.owner || route.root != path);
            routes.push(Route {
                owner: self.owner,
                root: path.to_owned(),
                real: fs::canonicalize(path).ok().filter(|real| real != path),
                mode,
                handler: self.handler.clone(),
            });
        }
        let result = watches.renew(&mut os, path);
        if result.is_err() {
            watches
                .0
                .routes
                .write()
                .unwrap()
                .retain(|route| route.owner != self.owner || route.root != path);
            watches.release(&mut os, path);
        }
        result
    }

    pub(crate) fn unwatch(&mut self, path: &Path) {
        let mut os = self.watches.0.os.lock().unwrap();
        self.watches
            .0
            .routes
            .write()
            .unwrap()
            .retain(|route| route.owner != self.owner || route.root != path);
        self.watches.release(&mut os, path);
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let roots: Vec<_> = self
            .watches
            .0
            .routes
            .read()
            .unwrap()
            .iter()
            .filter(|route| route.owner == self.owner)
            .map(|route| route.root.clone())
            .collect();
        for root in roots {
            self.unwatch(&root);
        }
    }
}

#[cfg(test)]
impl Watches {
    pub(crate) fn watched(&self) -> (bool, usize) {
        let os = self.0.os.lock().unwrap();
        (os.watcher.is_some(), os.roots.len())
    }
}

#[cfg(test)]
mod tests {
    use std::{sync::mpsc, time::Duration};

    use super::*;

    fn listener(watches: &Watches) -> (Subscription, mpsc::Receiver<PathBuf>) {
        let (sender, receiver) = mpsc::channel();
        let subscription = watches.subscribe(move |event| {
            for path in event.iter().flat_map(|event| &event.paths) {
                let _ = sender.send(path.clone());
            }
        });
        (subscription, receiver)
    }

    fn hears(events: &mpsc::Receiver<PathBuf>, file: &str) -> bool {
        std::iter::from_fn(|| events.recv_timeout(Duration::from_secs(5)).ok())
            .any(|path| path.file_name().is_some_and(|name| name == file))
    }

    fn silent(events: &mpsc::Receiver<PathBuf>, file: &str) -> bool {
        !std::iter::from_fn(|| events.recv_timeout(Duration::from_millis(500)).ok())
            .any(|path| path.file_name().is_some_and(|name| name == file))
    }

    #[test]
    fn one_watcher_serves_every_folder_and_stops_with_the_last() {
        let temp = tempfile::tempdir().unwrap();
        let (one, two) = (temp.path().join("one"), temp.path().join("two"));
        fs::create_dir_all(&one).unwrap();
        fs::create_dir_all(&two).unwrap();
        let watches = Watches::default();
        assert_eq!(watches.watched(), (false, 0));

        let (mut first, first_events) = listener(&watches);
        let (mut second, second_events) = listener(&watches);
        assert!(first
            .watch(&temp.path().join("missing"), RecursiveMode::Recursive)
            .is_err());
        assert_eq!(watches.watched(), (false, 0));
        first.watch(&one, RecursiveMode::Recursive).unwrap();
        second.watch(&two, RecursiveMode::Recursive).unwrap();
        second.watch(&one, RecursiveMode::Recursive).unwrap();
        assert_eq!(watches.watched(), (true, 2));

        fs::write(one.join("shared"), "x").unwrap();
        assert!(hears(&first_events, "shared"));
        assert!(hears(&second_events, "shared"));
        fs::write(two.join("own"), "x").unwrap();
        assert!(hears(&second_events, "own"));
        assert!(silent(&first_events, "own"));

        // The folder the other one still watches stays watched.
        second.unwatch(&one);
        assert_eq!(watches.watched(), (true, 2));
        fs::write(one.join("kept"), "x").unwrap();
        assert!(hears(&first_events, "kept"));
        assert!(silent(&second_events, "kept"));

        drop(first);
        assert_eq!(watches.watched(), (true, 1));
        drop(second);
        assert_eq!(watches.watched(), (false, 0));
    }

    #[test]
    fn a_folder_watched_shallow_and_deep_reports_to_each_as_asked() {
        let temp = tempfile::tempdir().unwrap();
        let below = temp.path().join("below");
        fs::create_dir_all(&below).unwrap();
        let watches = Watches::default();
        let (mut shallow, shallow_events) = listener(&watches);
        let (mut deep, deep_events) = listener(&watches);
        deep.watch(temp.path(), RecursiveMode::Recursive).unwrap();
        shallow
            .watch(temp.path(), RecursiveMode::NonRecursive)
            .unwrap();

        fs::write(below.join("nested"), "x").unwrap();
        assert!(hears(&deep_events, "nested"));
        assert!(silent(&shallow_events, "nested"));
        fs::write(temp.path().join("top"), "x").unwrap();
        assert!(hears(&shallow_events, "top"));
    }
}
