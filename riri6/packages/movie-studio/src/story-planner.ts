export interface CharacterProfile {
  id: string;
  name: string;
  species: string;
  role: string;
  visualTraits: string[];
  personality: string[];
  abilities: string[];
  continuityLocks: string[];
}

export interface StoryProject {
  id: string;
  title: string;
  logline: string;
  language: string;
  targetAudience: string;
  characters: CharacterProfile[];
}

export interface SceneInput {
  id: string;
  sequence: number;
  location: string;
  timeOfDay: string;
  objective: string;
  characters: string[];
  action: string;
  dialogue?: string;
  shotType?: string;
  durationSeconds: number;
}

export interface PlannedScene extends SceneInput {
  continuityWarnings: string[];
}

export function validateStoryProject(project: StoryProject): void {
  if (!project.id.trim() || !project.title.trim() || !project.logline.trim()) {
    throw new Error("Project id, title and logline are required");
  }
  if (!project.language.trim() || !project.targetAudience.trim()) {
    throw new Error("Language and target audience are required");
  }
  const ids = new Set<string>();
  for (const character of project.characters) {
    if (!character.id.trim() || !character.name.trim() || !character.species.trim()) {
      throw new Error("Every character requires an id, name and species");
    }
    if (ids.has(character.id)) throw new Error("Character ids must be unique");
    ids.add(character.id);
    if (!character.visualTraits.length || !character.continuityLocks.length) {
      throw new Error(`Character ${character.name} needs visual traits and continuity locks`);
    }
  }
}

export function planScenes(project: StoryProject, scenes: SceneInput[]): PlannedScene[] {
  validateStoryProject(project);
  const ids = new Set<string>();
  const characterIds = new Set(project.characters.map(character => character.id));
  const names = new Map(project.characters.map(character => [character.id, character.name]));
  const ordered = [...scenes].sort((a, b) => a.sequence - b.sequence);
  for (const scene of ordered) {
    if (!scene.id.trim() || ids.has(scene.id)) throw new Error("Scene ids must be non-empty and unique");
    ids.add(scene.id);
    if (!Number.isSafeInteger(scene.sequence) || scene.sequence < 1) throw new Error("Scene sequence must be a positive integer");
    if (!scene.location.trim() || !scene.objective.trim() || !scene.action.trim()) {
      throw new Error("Scene location, objective and action are required");
    }
    if (!Number.isSafeInteger(scene.durationSeconds) || scene.durationSeconds < 1 || scene.durationSeconds > 3600) {
      throw new Error("Scene duration must be between 1 and 3600 seconds");
    }
    for (const id of scene.characters) {
      if (!characterIds.has(id)) throw new Error(`Unknown character id in scene: ${id}`);
    }
  }
  return ordered.map(scene => ({
    ...scene,
    continuityWarnings: scene.characters.flatMap(id => {
      const character = project.characters.find(item => item.id === id)!;
      return character.continuityLocks.map(lock => `${names.get(id)}: preserve ${lock}`);
    })
  }));
}

export function totalPlannedDuration(scenes: PlannedScene[]): number {
  return scenes.reduce((total, scene) => total + scene.durationSeconds, 0);
}
