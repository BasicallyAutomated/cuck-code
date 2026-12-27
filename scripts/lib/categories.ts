/**
 * Tauri `bundle.category` → freedesktop `Categories=`, mirroring tauri-bundler 2.x `category.rs`
 * (`FromStr` canonicalization + `freedesktop_categories()`), so the reference .desktop entry we generate
 * lists exactly what the bundler writes into the .deb/.rpm.
 */

const FREEDESKTOP: Readonly<Record<string, string>> = {
  Business: 'Office;',
  DeveloperTool: 'Development;',
  Education: 'Education;',
  Entertainment: 'Network;',
  Finance: 'Office;Finance;',
  Game: 'Game;',
  ActionGame: 'Game;ActionGame;',
  AdventureGame: 'Game;AdventureGame;',
  ArcadeGame: 'Game;ArcadeGame;',
  BoardGame: 'Game;BoardGame;',
  CardGame: 'Game;CardGame;',
  CasinoGame: 'Game;',
  DiceGame: 'Game;',
  EducationalGame: 'Game;Education;',
  FamilyGame: 'Game;',
  KidsGame: 'Game;KidsGame;',
  MusicGame: 'Game;',
  PuzzleGame: 'Game;LogicGame;',
  RacingGame: 'Game;',
  RolePlayingGame: 'Game;RolePlaying;',
  SimulationGame: 'Game;Simulation;',
  SportsGame: 'Game;SportsGame;',
  StrategyGame: 'Game;StrategyGame;',
  TriviaGame: 'Game;',
  WordGame: 'Game;',
  GraphicsAndDesign: 'Graphics;',
  HealthcareAndFitness: 'Science;',
  Lifestyle: 'Education;',
  Medical: 'Science;MedicalSoftware;',
  Music: 'AudioVideo;Audio;Music;',
  News: 'Network;News;',
  Photography: 'Graphics;Photography;',
  Productivity: 'Office;',
  Reference: 'Education;',
  SocialNetworking: 'Network;',
  Sports: 'Education;Sports;',
  Travel: 'Education;',
  Utility: 'Utility;',
  Video: 'AudioVideo;Video;',
  Weather: 'Science;',
};

/** Extra spellings the bundler accepts (its CATEGORY_STRINGS table) beyond the variant names themselves. */
const ALIASES: Readonly<Record<string, string>> = {
  developer: 'DeveloperTool',
  developertools: 'DeveloperTool',
  development: 'DeveloperTool',
  fitness: 'HealthcareAndFitness',
  healthcarefitness: 'HealthcareAndFitness',
  graphicdesign: 'GraphicsAndDesign',
  graphicsdesign: 'GraphicsAndDesign',
  logicgame: 'PuzzleGame',
  medicalsoftware: 'Medical',
  roleplaying: 'RolePlayingGame',
  rpg: 'RolePlayingGame',
  socialnetwork: 'SocialNetworking',
  utilities: 'Utility',
};

const MACOS_PREFIX = 'public.app-category.';

function variantOf(category: string): string | undefined {
  let key = category.toLowerCase();
  if (key.startsWith(MACOS_PREFIX)) key = key.slice(MACOS_PREFIX.length);
  key = key.replaceAll(' ', '').replaceAll('-', '');
  const direct = Object.keys(FREEDESKTOP).find((variant) => {
    const v = variant.toLowerCase();
    return key === v || key === `${v}s`;
  });
  return direct ?? ALIASES[key];
}

export function freedesktopCategories(category: string): string {
  const variant = variantOf(category);
  const categories = variant === undefined ? undefined : FREEDESKTOP[variant];
  if (categories === undefined)
    throw new Error(`unknown bundle category "${category}" (use a tauri-bundler AppCategory name)`);
  return categories;
}
