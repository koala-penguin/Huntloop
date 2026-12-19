import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import ko from "../../messages/ko.json";
import { AI_TASKS, DEFAULT_TASK_EFFORT } from "@/shared/ai-settings";
import { getFakeGenerator } from "@/server/ai/fake/transport";
import "@/server/ai/fake/generators";

/**
 * Every AI task needs the same pieces (see CONTRIBUTING): a default effort, a name and description in both
 * languages for Settings and Usage, and a demo-mode generator so the app and the tests work without a key.
 */
describe("AI task wiring", () => {
  it.each([...AI_TASKS])("%s has an effort, en and ko labels and a demo generator", (task) => {
    expect(DEFAULT_TASK_EFFORT[task]).toBeTruthy();
    for (const messages of [en, ko] as Array<{ aiTasks: Record<string, { name?: string; description?: string }> }>) {
      expect(messages.aiTasks[task]?.name, `${task} name`).toBeTruthy();
      expect(messages.aiTasks[task]?.description, `${task} description`).toBeTruthy();
    }
    expect(getFakeGenerator(task), `${task} demo generator`).toBeTypeOf("function");
  });

  it("lists no labels for tasks that don't exist", () => {
    for (const messages of [en, ko]) expect(Object.keys(messages.aiTasks).sort()).toEqual([...AI_TASKS].sort());
  });
});
