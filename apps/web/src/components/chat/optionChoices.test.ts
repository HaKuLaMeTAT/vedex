import { expect, it } from "vitest";
import type { ConfigOption } from "~/api/types";
import type { Translate } from "~/i18n";
import { zh } from "~/i18n/zh";
import { optionText, prepare } from "./optionChoices";

const t: Translate = (key) => zh[key];
const option: ConfigOption = {
  id: "sandbox", name: "Sandbox", category: "mode", currentValue: "full-access", description: null,
  choices: [{ value: "full-access", name: "Full access", group: null, description: null, danger: false }],
};

it("localizes known wording without changing native values or permission warnings", () => {
  expect(optionText(t, "reasoning_effort")).toBe("推理强度");
  expect(optionText(t, "Agent-specific mode")).toBe("Agent-specific mode");
  expect(prepare(option, t)[0]).toMatchObject({ label: zh["option.fullAccess"], value: "full-access", danger: true });
});

it("preserves model names even when they resemble settings or model ids", () => {
  const choices = ["Fast", "custom-model-v2"].map((name) => ({ ...option.choices[0]!, name, value: name }));
  expect(prepare({ ...option, id: "model", category: "model", choices }, t).map((item) => item.label))
    .toEqual(["Fast", "custom-model-v2"]);
});
