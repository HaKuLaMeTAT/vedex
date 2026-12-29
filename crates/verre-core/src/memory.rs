/// Gives the system back what the allocator holds on to after large releases. Reading long
/// transcripts allocates hundreds of megabytes for a moment, and the Windows heap keeps much of
/// that committed for the life of the process unless asked.
pub(crate) fn release_free() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Memory::{HeapOptimizeResources, HeapSetInformation};

        // HEAP_OPTIMIZE_RESOURCES_INFORMATION: version 1, no flags.
        let request: [u32; 2] = [1, 0];
        // A null heap means every heap of the process. It is only advice, so failure is moot.
        unsafe {
            HeapSetInformation(
                std::ptr::null_mut(),
                HeapOptimizeResources,
                request.as_ptr().cast(),
                std::mem::size_of_val(&request),
            );
        }
    }
}
