import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../packages/movie-studio/src/story-planner.ts", import.meta.url)), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const studio = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

const project = {
  id: "baxter-pilot", title: "Baxter Adventure Series", logline: "A young honey badger uncovers an ancient secret.",
  language: "English", targetAudience: "Worldwide family adventure audience",
  characters: [
    { id: "baxter", name: "Baxter", species: "Honey badger", role: "Hero",
      visualTraits: ["honey-badger anatomy", "two hands", "dark adventure outfit"],
      personality: ["witty", "fearless", "clever"], abilities: ["mysterious powers"],
      continuityLocks: ["species is honey badger", "two hands", "recognizable face and proportions"] },
    { id: "shayra", name: "Shayra", species: "White tiger", role: "Companion",
      visualTraits: ["white tiger coat", "slightly larger than Baxter"],
      personality: ["gentle", "calm", "loyal"], abilities: ["extraordinary speed", "light powers"],
      continuityLocks: ["white tiger identity", "larger than Baxter", "gentle protective nature"] }
  ]
};

test("story bible accepts Baxter and Shayra canonical identity", () => {
  assert.doesNotThrow(() => studio.validateStoryProject(project));
});

test("story planner sorts scenes and carries character continuity locks", () => {
  const result = studio.planScenes(project, [
    { id: "s2", sequence: 2, location: "Ancient forest", timeOfDay: "Night",
      objective: "Reveal a threat", characters: ["shayra"], action: "Shayra protects Baxter", durationSeconds: 20 },
    { id: "s1", sequence: 1, location: "Hidden trail", timeOfDay: "Dusk",
      objective: "Introduce hero", characters: ["baxter"], action: "Baxter discovers a map", durationSeconds: 15 }
  ]);
  assert.deepEqual(result.map(scene => scene.id), ["s1", "s2"]);
  assert.match(result[0].continuityWarnings.join(" "), /honey badger/);
  assert.equal(studio.totalPlannedDuration(result), 35);
});

test("unknown character references and invalid duration are rejected", () => {
  assert.throws(() => studio.planScenes(project, [{
    id: "bad", sequence: 1, location: "Forest", timeOfDay: "Night",
    objective: "Test", characters: ["unknown"], action: "Run", durationSeconds: 5
  }]), /Unknown character/);
  assert.throws(() => studio.planScenes(project, [{
    id: "bad2", sequence: 1, location: "Forest", timeOfDay: "Night",
    objective: "Test", characters: ["baxter"], action: "Run", durationSeconds: 0
  }]), /duration/);
});

test("duplicate character identifiers are rejected", () => {
  const invalid = { ...project, characters: [project.characters[0], { ...project.characters[1], id: "baxter" }] };
  assert.throws(() => studio.validateStoryProject(invalid), /unique/);
});
