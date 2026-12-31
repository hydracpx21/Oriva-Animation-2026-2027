import type { Vec3 } from '../../types';

export interface AnimalSizeSpec {
  label: string;
  targetSize: number;
  minOk: number;
  maxOk: number;
  /** Optional wingspan/body split for flying animals (birds, pterosaurs, bats, butterflies). */
  wingspanTarget?: number;
  wingspanMinOk?: number;
  wingspanMaxOk?: number;
  /** When true, prefer upright Y height if the model stands vertically. */
  preferHeight?: boolean;
  /** Pattern tested against normalized ASCII lowercase tokenized text. */
  pattern: RegExp;
  /** Optional negative pattern to exclude non-animal homonyms. */
  exclude?: RegExp;
}

export function normalizeAnimalSearchText(raw: string): string {
  return (raw || '')
    .replace(/\.[^.]+$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-./\\:|,()+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const VEHICLE_CONTEXT_RE =
  /\b(car|cars|carro|carros|vehicle|veiculo|auto|automovel|sedan|suv|coupe|roadster|ford|shelby|chevy|chevrolet|dodge|volkswagen|vw|wheel|wheels|tire|tires|pneu|chassis|exhaust|headlight|steering|engine|motor)\b/i;

const ANIMAL_CONTEXT_RE =
  /\b(animal|creature|criatura|wildlife|fauna|pet|fish|shark|whale|dino|dinosaur|reptile|mammal|bird|insect|fur|scale|scales|fin|fins|tail|claw|claws|paw|paws|beak|wing|wings|fang|fangs|horn|horns|tusk|tusks|swim|roar|bark|meow|skeleton|rig)\b/i;

const FROG_ACCENTED_RE = /\b(rã|rãs)\b/i;

/**
 * Real-world metric species database (1.0 unit = 1.0 meter).
 * Ordered strictly from most specific (multi-word / compound species) to generic categories
 * so e.g. "whale shark" resolves as 10m (not whale 14m or shark 4.2m),
 * "seahorse" resolves as 0.18m (not horse 2.4m), and "white pointer" resolves as 4.6m.
 */
export const ANIMAL_SIZE_SPECS: AnimalSizeSpec[] = [
  // ===========================================================================
  // MARINE ANIMALS — SHARKS (Tubarões)
  // ===========================================================================
  {
    label: 'megalodon',
    targetSize: 15.0,
    minOk: 11.0,
    maxOk: 18.5,
    pattern: /\b(megalodon|otodus|carcharocles)\b/,
  },
  {
    label: 'tubarão-baleia',
    targetSize: 10.0,
    minOk: 7.0,
    maxOk: 13.5,
    pattern: /\b(whale\s*shark|whaleshark|tubarao\s*baleia|rhincodon)\b/,
  },
  {
    label: 'tubarão-peregrino',
    targetSize: 8.0,
    minOk: 6.0,
    maxOk: 10.5,
    pattern: /\b(basking\s*shark|tubarao\s*frade|tubarao\s*peregrino|cetorhinus)\b/,
  },
  {
    label: 'tubarão-branco',
    targetSize: 4.6,
    minOk: 3.4,
    maxOk: 6.2,
    pattern: /\b(great\s*white(\s*shark)?|white\s*shark|white\s*pointer|whitepointer|carcharodon|tubarao\s*branco|gran\s*blanco|tiburon\s*blanco)\b/,
  },
  {
    label: 'tubarão-tigre',
    targetSize: 4.1,
    minOk: 3.1,
    maxOk: 5.2,
    pattern: /\b(tiger\s*shark|tigershark|tubarao\s*tigre|galeocerdo)\b/,
  },
  {
    label: 'tubarão-martelo',
    targetSize: 3.8,
    minOk: 2.7,
    maxOk: 5.2,
    pattern: /\b(hammer\s*head(\s*shark)?|hammerhead|tubarao\s*martelo|sphyrna)\b/,
  },
  {
    label: 'tubarão-raposa',
    targetSize: 4.2,
    minOk: 3.0,
    maxOk: 5.5,
    pattern: /\b(thresher(\s*shark)?|tubarao\s*raposa|alopias)\b/,
  },
  {
    label: 'tubarão-mako',
    targetSize: 3.2,
    minOk: 2.4,
    maxOk: 4.1,
    pattern: /\b(mako(\s*shark)?|tubarao\s*mako|anequim|isurus)\b/,
  },
  {
    label: 'tubarão-azul',
    targetSize: 3.0,
    minOk: 2.2,
    maxOk: 3.8,
    pattern: /\b(blue\s*shark|tubarao\s*azul|prionace)\b/,
  },
  {
    label: 'tubarão-touro',
    targetSize: 2.8,
    minOk: 2.1,
    maxOk: 3.6,
    pattern: /\b(bull\s*shark|bullshark|tubarao\s*touro|cabeca\s*chata)\b/,
  },
  {
    label: 'tubarão-lixa',
    targetSize: 2.6,
    minOk: 1.9,
    maxOk: 3.4,
    pattern: /\b(nurse\s*shark|tubarao\s*lixa|ginglymostoma)\b/,
  },
  {
    label: 'tubarão-baleia/recife',
    targetSize: 2.1,
    minOk: 1.5,
    maxOk: 2.9,
    pattern: /\b((reef|lemon|sand\s*tiger|blacktip|whitetip|leopard|goblin)\s*shark|tubarao\s*(recife|limao|mangona|leopardo|duende))\b/,
  },
  {
    label: 'cação',
    targetSize: 0.95,
    minOk: 0.55,
    maxOk: 1.45,
    pattern: /\b(dogfish|catshark|bamboo\s*shark|horn\s*shark|cacao)\b/,
  },
  {
    label: 'tubarão',
    targetSize: 4.2,
    minOk: 2.2,
    maxOk: 6.0,
    pattern: /\b(shark|sharks|tubarao|tubaroes|tiburon|tiburones|requin|requins)\b/,
  },

  // ===========================================================================
  // MARINE ANIMALS — WHALES & CETACEANS (Baleias, Orcas, Golfinhos)
  // ===========================================================================
  {
    label: 'baleia-azul',
    targetSize: 25.0,
    minOk: 20.0,
    maxOk: 30.5,
    pattern: /\b(blue\s*whale|bluewhale|baleia\s*azul|balaenoptera\s*musculus)\b/,
  },
  {
    label: 'baleia-fin',
    targetSize: 20.0,
    minOk: 16.0,
    maxOk: 24.5,
    pattern: /\b(fin\s*whale|finback|baleia\s*fin|rorqual)\b/,
  },
  {
    label: 'cachalote',
    targetSize: 16.0,
    minOk: 12.0,
    maxOk: 19.5,
    pattern: /\b(sperm\s*whale|cachalote|physeter)\b/,
  },
  {
    label: 'baleia-franca',
    targetSize: 15.0,
    minOk: 12.0,
    maxOk: 18.5,
    pattern: /\b(right\s*whale|bowhead(\s*whale)?|baleia\s*franca)\b/,
  },
  {
    label: 'baleia-jubarte',
    targetSize: 14.0,
    minOk: 11.0,
    maxOk: 17.5,
    pattern: /\b(humpback(\s*whale)?|jubarte|baleia\s*jubarte|megaptera)\b/,
  },
  {
    label: 'baleia-cinzenta',
    targetSize: 13.0,
    minOk: 10.0,
    maxOk: 15.5,
    pattern: /\b(gr[ae]y\s*whale|baleia\s*cinzenta)\b/,
  },
  {
    label: 'baleia-minke',
    targetSize: 8.5,
    minOk: 6.5,
    maxOk: 10.5,
    pattern: /\b(minke(\s*whale)?|baleia\s*minke)\b/,
  },
  {
    label: 'orca',
    targetSize: 7.0,
    minOk: 5.2,
    maxOk: 9.2,
    pattern: /\b(orca|orcinus|killer\s*whale|killerwhale|baleia\s*assassina)\b/,
  },
  {
    label: 'baleia-piloto',
    targetSize: 5.5,
    minOk: 4.0,
    maxOk: 7.0,
    pattern: /\b(pilot\s*whale|baleia\s*piloto)\b/,
  },
  {
    label: 'narval',
    targetSize: 4.5,
    minOk: 3.5,
    maxOk: 5.6,
    pattern: /\b(narwhal|narval|monodon)\b/,
  },
  {
    label: 'beluga',
    targetSize: 4.2,
    minOk: 3.2,
    maxOk: 5.5,
    pattern: /\b(beluga(\s*whale)?|baleia\s*branca)\b/,
  },
  {
    label: 'baleia',
    targetSize: 14.0,
    minOk: 7.0,
    maxOk: 26.0,
    pattern: /\b(whale|whales|baleia|baleias|ballena|baleine)\b/,
  },
  {
    label: 'golfinho',
    targetSize: 2.6,
    minOk: 1.8,
    maxOk: 3.6,
    pattern: /\b(dolphin|dolphins|bottlenose|tursiops|porpoise|golfinho|golfinhos|boto|toninha|delfin)\b/,
  },

  // ===========================================================================
  // MARINE ANIMALS — RAYS, TURTLES, PINNIPEDS, CEPHALOPODS, CRUSTACEANS, FISH
  // ===========================================================================
  {
    label: 'raia-manta',
    targetSize: 4.5,
    minOk: 3.0,
    maxOk: 6.5,
    pattern: /\b(manta\s*ray|mantaray|manta|raia\s*manta|jamanta|mobula)\b/,
  },
  {
    label: 'arraia',
    targetSize: 1.4,
    minOk: 0.75,
    maxOk: 2.3,
    pattern: /\b(sting\s*ray|stingray|eagle\s*ray|electric\s*ray|sawfish|peixe\s*serra|arraia|raia)\b/,
  },
  {
    label: 'tartaruga-de-couro',
    targetSize: 1.9,
    minOk: 1.4,
    maxOk: 2.4,
    pattern: /\b(leatherback(\s*turtle)?|tartaruga\s*de\s*couro)\b/,
  },
  {
    label: 'tartaruga-marinha',
    targetSize: 1.1,
    minOk: 0.72,
    maxOk: 1.55,
    pattern: /\b(sea\s*turtle|seaturtle|green\s*turtle|loggerhead|hawksbill|tartaruga\s*marinha)\b/,
  },
  {
    label: 'elefante-marinho',
    targetSize: 4.4,
    minOk: 3.0,
    maxOk: 5.6,
    pattern: /\b(elephant\s*seal|elefante\s*marinho)\b/,
  },
  {
    label: 'morsa',
    targetSize: 3.0,
    minOk: 2.2,
    maxOk: 3.8,
    pattern: /\b(walrus|morsa|odobenus)\b/,
  },
  {
    label: 'peixe-boi',
    targetSize: 3.0,
    minOk: 2.2,
    maxOk: 4.0,
    pattern: /\b(manatee|dugong|peixe\s*boi|trichechus)\b/,
  },
  {
    label: 'leão-marinho',
    targetSize: 2.2,
    minOk: 1.6,
    maxOk: 2.9,
    pattern: /\b(sea\s*lion|sealion|leao\s*marinho)\b/,
  },
  {
    label: 'foca',
    targetSize: 1.7,
    minOk: 1.15,
    maxOk: 2.5,
    pattern: /\b((harbor|leopard|fur|harp|monk|grey|gray)\s*seal|seal|seals|foca|focas)\b/,
    exclude: /\b(sealed|sealing|navy\s*seal)\b/,
  },
  {
    label: 'lontra-marinha',
    targetSize: 1.2,
    minOk: 0.9,
    maxOk: 1.5,
    pattern: /\b(sea\s*otter|lontra\s*marinha)\b/,
  },
  {
    label: 'pinguim-imperador',
    targetSize: 1.15,
    minOk: 0.9,
    maxOk: 1.38,
    preferHeight: true,
    pattern: /\b(emperor\s*penguin|king\s*penguin|pinguim\s*imperador)\b/,
  },
  {
    label: 'pinguim',
    targetSize: 0.70,
    minOk: 0.45,
    maxOk: 1.05,
    preferHeight: true,
    pattern: /\b(penguin|penguins|pinguim|pinguins)\b/,
  },
  {
    label: 'lula-colossal',
    targetSize: 11.5,
    minOk: 8.0,
    maxOk: 15.0,
    pattern: /\b(colossal\s*squid|kraken|lula\s*colossal)\b/,
  },
  {
    label: 'lula-gigante',
    targetSize: 9.5,
    minOk: 6.0,
    maxOk: 13.5,
    pattern: /\b(giant\s*squid|architeuthis|lula\s*gigante)\b/,
  },
  {
    label: 'lula',
    targetSize: 0.60,
    minOk: 0.25,
    maxOk: 1.2,
    pattern: /\b(squid|calamari|lula)\b/,
  },
  {
    label: 'polvo-gigante',
    targetSize: 3.0,
    minOk: 2.0,
    maxOk: 4.5,
    pattern: /\b(giant(\s*pacific)?\s*octopus|polvo\s*gigante)\b/,
  },
  {
    label: 'polvo',
    targetSize: 1.05,
    minOk: 0.42,
    maxOk: 2.2,
    pattern: /\b(octopus|octopuses|polvo|polvos)\b/,
  },
  {
    label: 'sépia',
    targetSize: 0.38,
    minOk: 0.18,
    maxOk: 0.65,
    pattern: /\b(cuttlefish|sepia|choco)\b/,
  },
  {
    label: 'náutilo',
    targetSize: 0.22,
    minOk: 0.14,
    maxOk: 0.30,
    pattern: /\b(nautilus|nautilo)\b/,
  },
  {
    label: 'água-viva',
    targetSize: 0.55,
    minOk: 0.20,
    maxOk: 1.6,
    pattern: /\b(jelly\s*fish|jellyfish|medusa|agua\s*viva)\b/,
  },
  {
    label: 'cavalo-marinho',
    targetSize: 0.18,
    minOk: 0.09,
    maxOk: 0.32,
    pattern: /\b(sea\s*horse|seahorse|cavalo\s*marinho|hippocampus)\b/,
  },
  {
    label: 'estrela-do-mar',
    targetSize: 0.25,
    minOk: 0.12,
    maxOk: 0.45,
    pattern: /\b(star\s*fish|starfish|sea\s*star|estrela\s*do\s*mar)\b/,
  },
  {
    label: 'ouriço-do-mar',
    targetSize: 0.12,
    minOk: 0.06,
    maxOk: 0.22,
    pattern: /\b(sea\s*urchin|ourico\s*do\s*mar)\b/,
  },
  {
    label: 'caranguejo-gigante',
    targetSize: 1.25,
    minOk: 0.70,
    maxOk: 2.0,
    pattern: /\b((king|spider|coconut)\s*crab|caranguejo\s*gigante)\b/,
  },
  {
    label: 'paguro',
    targetSize: 0.12,
    minOk: 0.05,
    maxOk: 0.22,
    pattern: /\b(hermit\s*crab|paguro)\b/,
  },
  {
    label: 'caranguejo',
    targetSize: 0.24,
    minOk: 0.12,
    maxOk: 0.45,
    pattern: /\b(crab|crabs|caranguejo|siri|cangrejo)\b/,
  },
  {
    label: 'lagosta',
    targetSize: 0.45,
    minOk: 0.25,
    maxOk: 0.75,
    pattern: /\b(lobster|lagosta|crawfish|crayfish)\b/,
  },
  {
    label: 'camarão',
    targetSize: 0.14,
    minOk: 0.06,
    maxOk: 0.25,
    pattern: /\b(shrimp|prawn|camarao|camaroes)\b/,
  },
  {
    label: 'peixe-lua',
    targetSize: 2.4,
    minOk: 1.6,
    maxOk: 3.3,
    pattern: /\b(ocean\s*sunfish|sunfish|mola\s*mola|peixe\s*lua)\b/,
  },
  {
    label: 'espadarte',
    targetSize: 3.2,
    minOk: 2.2,
    maxOk: 4.5,
    pattern: /\b(sword\s*fish|swordfish|espadarte|peixe\s*espada)\b/,
  },
  {
    label: 'marlim',
    targetSize: 3.0,
    minOk: 2.0,
    maxOk: 4.2,
    pattern: /\b(marlin|sailfish|peixe\s*vela|agulhao)\b/,
  },
  {
    label: 'atum',
    targetSize: 2.0,
    minOk: 1.2,
    maxOk: 3.0,
    pattern: /\b((bluefin|yellowfin)?\s*tuna|atum)\b/,
  },
  {
    label: 'pirarucu',
    targetSize: 2.3,
    minOk: 1.5,
    maxOk: 3.1,
    pattern: /\b(pirarucu|arapaima)\b/,
  },
  {
    label: 'esturjão',
    targetSize: 2.4,
    minOk: 1.5,
    maxOk: 3.8,
    pattern: /\b(sturgeon|esturjao)\b/,
  },
  {
    label: 'celacanto',
    targetSize: 1.6,
    minOk: 1.2,
    maxOk: 2.1,
    pattern: /\b(coelacanth|celacanto)\b/,
  },
  {
    label: 'barracuda',
    targetSize: 1.4,
    minOk: 0.9,
    maxOk: 1.9,
    pattern: /\b(barracuda)\b/,
  },
  {
    label: 'enguia',
    targetSize: 1.5,
    minOk: 0.8,
    maxOk: 2.6,
    pattern: /\b(moray(\s*eel)?|electric\s*eel|eel|moreia|enguia)\b/,
  },
  {
    label: 'peixe-diabo',
    targetSize: 0.45,
    minOk: 0.20,
    maxOk: 1.0,
    pattern: /\b(angler\s*fish|anglerfish|peixe\s*diabo)\b/,
  },
  {
    label: 'bagre',
    targetSize: 0.90,
    minOk: 0.45,
    maxOk: 1.6,
    pattern: /\b(cat\s*fish|catfish|bagre)\b/,
  },
  {
    label: 'salmão',
    targetSize: 0.85,
    minOk: 0.55,
    maxOk: 1.2,
    pattern: /\b(salmon|salmao)\b/,
  },
  {
    label: 'carpa',
    targetSize: 0.60,
    minOk: 0.35,
    maxOk: 0.95,
    pattern: /\b(koi(\s*fish)?|carp|carpa)\b/,
  },
  {
    label: 'truta',
    targetSize: 0.45,
    minOk: 0.25,
    maxOk: 0.75,
    pattern: /\b(trout|truta)\b/,
  },
  {
    label: 'peixe-leão',
    targetSize: 0.35,
    minOk: 0.20,
    maxOk: 0.48,
    pattern: /\b(lion\s*fish|lionfish|peixe\s*leao)\b/,
  },
  {
    label: 'baiacu',
    targetSize: 0.30,
    minOk: 0.14,
    maxOk: 0.52,
    pattern: /\b(puffer\s*fish|pufferfish|blowfish|baiacu)\b/,
  },
  {
    label: 'piranha',
    targetSize: 0.28,
    minOk: 0.16,
    maxOk: 0.42,
    pattern: /\b(piranha)\b/,
  },
  {
    label: 'peixe-palhaço',
    targetSize: 0.11,
    minOk: 0.06,
    maxOk: 0.16,
    pattern: /\b(clown\s*fish|clownfish|peixe\s*palhaco|anemonefish)\b/,
  },
  {
    label: 'peixe-dourado',
    targetSize: 0.16,
    minOk: 0.08,
    maxOk: 0.28,
    pattern: /\b(gold\s*fish|goldfish|peixe\s*dourado|kingyo)\b/,
  },
  {
    label: 'peixe-betta',
    targetSize: 0.07,
    minOk: 0.04,
    maxOk: 0.12,
    pattern: /\b(betta|guppy|neon\s*tetra|angelfish|acara\s*bandeira)\b/,
  },
  {
    label: 'peixe',
    targetSize: 0.40,
    minOk: 0.12,
    maxOk: 0.90,
    pattern: /\b(fish|fishes|peixe|peixes|pez|peces|poisson|bass|cod|mackerel|snapper|tilapia|perch|pike|sardine|herring|anchovy)\b/,
  },

  // ===========================================================================
  // PREHISTORIC & DINOSAURS (Dinossauros e Criaturas Pré-Históricas)
  // ===========================================================================
  {
    label: 'argentinossauro',
    targetSize: 32.0,
    minOk: 25.0,
    maxOk: 38.0,
    pattern: /\b(argentinosaurus|patagotitan|dreadnoughtus)\b/,
  },
  {
    label: 'titanossauro',
    targetSize: 26.0,
    minOk: 20.0,
    maxOk: 32.0,
    pattern: /\b(titanosaurus|alamosaurus|sauroposeidon|mamenchisaurus)\b/,
  },
  {
    label: 'diplodoco',
    targetSize: 25.0,
    minOk: 20.0,
    maxOk: 30.0,
    pattern: /\b(diplodocus|diplodoco)\b/,
  },
  {
    label: 'braquiossauro',
    targetSize: 22.0,
    minOk: 17.5,
    maxOk: 27.0,
    pattern: /\b(brachiosaurus|braquiossauro|giraffatitan)\b/,
  },
  {
    label: 'apatossauro',
    targetSize: 21.0,
    minOk: 17.0,
    maxOk: 25.0,
    pattern: /\b(brontosaurus|brontossauro|apatosaurus|apatossauro)\b/,
  },
  {
    label: 'espinossauro',
    targetSize: 14.5,
    minOk: 11.5,
    maxOk: 17.5,
    pattern: /\b(spinosaurus|espinossauro|spino)\b/,
  },
  {
    label: 'mosassauro',
    targetSize: 13.0,
    minOk: 9.5,
    maxOk: 17.0,
    pattern: /\b(mosasaurus|mosassauro)\b/,
  },
  {
    label: 'giganotossauro',
    targetSize: 13.0,
    minOk: 10.5,
    maxOk: 15.0,
    pattern: /\b(giganotosaurus|giganotossauro|carcharodontosaurus|mapusaurus)\b/,
  },
  {
    label: 'tiranossauro rex',
    targetSize: 12.3,
    minOk: 9.8,
    maxOk: 14.5,
    pattern: /\b(tyrannosaurus(\s*rex)?|tiranossauro(\s*rex)?|t\s*rex|trex)\b/,
  },
  {
    label: 'elasmossauro',
    targetSize: 11.0,
    minOk: 8.0,
    maxOk: 14.0,
    pattern: /\b(elasmosaurus|elasmossauro)\b/,
  },
  {
    label: 'plesiossauro',
    targetSize: 4.5,
    minOk: 3.0,
    maxOk: 7.0,
    pattern: /\b(plesiosaur|plesiosaurus|plesiossauro|nessie|liopleurodon|kronosaurus)\b/,
  },
  {
    label: 'ictiossauro',
    targetSize: 3.2,
    minOk: 2.0,
    maxOk: 5.5,
    pattern: /\b(ichthyosaur|ichthyosaurus|ictiossauro)\b/,
  },
  {
    label: 'dunkleosteus',
    targetSize: 6.0,
    minOk: 4.0,
    maxOk: 8.5,
    pattern: /\b(dunkleosteus)\b/,
  },
  {
    label: 'parassaurolofo',
    targetSize: 9.5,
    minOk: 7.5,
    maxOk: 11.5,
    pattern: /\b(parasaurolophus|parassaurolofo|edmontosaurus|corythosaurus|lambeosaurus)\b/,
  },
  {
    label: 'iguanodon',
    targetSize: 9.5,
    minOk: 7.5,
    maxOk: 11.5,
    pattern: /\b(iguanodon|iguanodonte)\b/,
  },
  {
    label: 'terizinossauro',
    targetSize: 9.5,
    minOk: 7.5,
    maxOk: 11.5,
    pattern: /\b(therizinosaurus|terizinossauro)\b/,
  },
  {
    label: 'tricerátops',
    targetSize: 8.5,
    minOk: 7.0,
    maxOk: 10.0,
    pattern: /\b(triceratops|torosaurus|styracosaurus)\b/,
  },
  {
    label: 'estegossauro',
    targetSize: 8.5,
    minOk: 7.0,
    maxOk: 10.0,
    pattern: /\b(stegosaurus|estegossauro|kentrosaurus)\b/,
  },
  {
    label: 'alossauro',
    targetSize: 8.5,
    minOk: 7.0,
    maxOk: 10.5,
    pattern: /\b(allosaurus|alossauro|baryonyx|suchomimus|acrocanthosaurus)\b/,
  },
  {
    label: 'carnotauro',
    targetSize: 8.0,
    minOk: 6.5,
    maxOk: 9.5,
    pattern: /\b(carnotaurus|carnotauro|majungasaurus)\b/,
  },
  {
    label: 'anquilossauro',
    targetSize: 7.0,
    minOk: 5.5,
    maxOk: 8.5,
    pattern: /\b(ankylosaurus|anquilossauro|euoplocephalus)\b/,
  },
  {
    label: 'dilofossauro',
    targetSize: 6.5,
    minOk: 5.0,
    maxOk: 7.5,
    pattern: /\b(dilophosaurus|dilofossauro|ceratosaurus|ceratossauro|albertosaurus)\b/,
  },
  {
    label: 'gallimimus',
    targetSize: 6.0,
    minOk: 4.5,
    maxOk: 7.5,
    pattern: /\b(gallimimus|struthiomimus|ornithomimus)\b/,
  },
  {
    label: 'utahraptor',
    targetSize: 5.5,
    minOk: 3.5,
    maxOk: 7.0,
    pattern: /\b(utahraptor|deinonychus|pyroraptor|atrociraptor)\b/,
  },
  {
    label: 'paquicefalossauro',
    targetSize: 4.5,
    minOk: 3.5,
    maxOk: 5.5,
    pattern: /\b(pachycephalosaurus|paquicefalossauro|stygimoloch|dracorex)\b/,
  },
  {
    label: 'velociraptor',
    targetSize: 2.0,
    minOk: 1.5,
    maxOk: 2.9,
    pattern: /\b(velociraptor|raptor|oviraptor)\b/,
  },
  {
    label: 'compsognathus',
    targetSize: 1.0,
    minOk: 0.7,
    maxOk: 1.4,
    pattern: /\b(compsognathus|compy|archaeopteryx|microraptor)\b/,
  },
  {
    label: 'quetzalcoatlus',
    targetSize: 5.5,
    minOk: 4.0,
    maxOk: 7.0,
    wingspanTarget: 10.5,
    wingspanMinOk: 8.0,
    wingspanMaxOk: 13.0,
    pattern: /\b(quetzalcoatlus|hatzegopteryx)\b/,
  },
  {
    label: 'pterossauro',
    targetSize: 2.0,
    minOk: 1.4,
    maxOk: 3.0,
    wingspanTarget: 5.6,
    wingspanMinOk: 3.5,
    wingspanMaxOk: 7.5,
    pattern: /\b(pteranodon|pterodactyl|pterodactilo|pterosaur|pterossauro|dimorphodon)\b/,
  },
  {
    label: 'mamute',
    targetSize: 5.8,
    minOk: 4.5,
    maxOk: 7.0,
    pattern: /\b(mammoth|mamute|mastodon)\b/,
  },
  {
    label: 'tigre-dentes-de-sabre',
    targetSize: 2.0,
    minOk: 1.5,
    maxOk: 2.5,
    pattern: /\b(smilodon|sabertooth|sabretooth|dente\s*de\s*sabre|dentes\s*de\s*sabre)\b/,
  },
  {
    label: 'dinossauro',
    targetSize: 7.5,
    minOk: 3.5,
    maxOk: 13.5,
    pattern: /\b(dinosaur|dinosaurs|dinossauro|dinossauros|dino|theropod|sauropod)\b/,
  },

  // ===========================================================================
  // PETS (Cães, Gatos, Roedores, Aves e Répteis domésticos)
  // ===========================================================================
  {
    label: 'filhote de cachorro',
    targetSize: 0.40,
    minOk: 0.25,
    maxOk: 0.58,
    pattern: /\b(puppy|puppies|pup|dog\s*puppy|cachorrinho|filhote\s*de\s*cachorro)\b/,
  },
  {
    label: 'cão de porte pequeno',
    targetSize: 0.50,
    minOk: 0.30,
    maxOk: 0.75,
    pattern: /\b(chihuahua|pomeranian|spitz|yorkshire|pug|dachshund|salsicha|shih\s*tzu|maltese|french\s*bulldog|buldogue\s*frances|beagle|corgi|jack\s*russell|terrier|toy\s*poodle|pinscher|bichon|papillon|pekinese)\b/,
  },
  {
    label: 'cão de porte grande',
    targetSize: 1.05,
    minOk: 0.75,
    maxOk: 1.38,
    pattern: /\b(great\s*dane|dogue\s*alemao|saint\s*bernard|mastiff|rottweiler|german\s*shepherd|pastor\s*alemao|husky|siberian\s*husky|golden\s*retriever|labrador|doberman|pitbull|boxer|dalmatian|dalmata|border\s*collie|samoyed|akita|chow\s*chow|greyhound|galgo|bernese|newfoundland|cane\s*corso|malinois)\b/,
  },
  {
    label: 'cachorro',
    targetSize: 0.85,
    minOk: 0.45,
    maxOk: 1.25,
    pattern: /\b(dog|dogs|doggy|hound|canine|shiba|poodle|bulldog|retriever|collie|spaniel|cachorro|cachorros|cao|caes|perro|chien)\b/,
  },
  {
    label: 'gatinho',
    targetSize: 0.30,
    minOk: 0.20,
    maxOk: 0.42,
    pattern: /\b(kitten|kittens|kitty|gatinho|gatinha)\b/,
  },
  {
    label: 'gato maine coon',
    targetSize: 0.85,
    minOk: 0.65,
    maxOk: 1.05,
    pattern: /\b(maine\s*coon)\b/,
  },
  {
    label: 'gato',
    targetSize: 0.52,
    minOk: 0.36,
    maxOk: 0.72,
    pattern: /\b(cat|cats|feline|siamese|persian\s*cat|sphynx|tabby|bengal\s*cat|ragdoll|gato|gata|gatos|felino|chat)\b/,
  },
  {
    label: 'coelho',
    targetSize: 0.38,
    minOk: 0.24,
    maxOk: 0.55,
    pattern: /\b(rabbit|rabbits|bunny|bunnies|hare|coelho|coelha|coelhos|lebre)\b/,
  },
  {
    label: 'hamster',
    targetSize: 0.13,
    minOk: 0.08,
    maxOk: 0.18,
    pattern: /\b(hamster|gerbil)\b/,
  },
  {
    label: 'porquinho-da-índia',
    targetSize: 0.26,
    minOk: 0.18,
    maxOk: 0.35,
    pattern: /\b(guinea\s*pig|cavy|porquinho\s*da\s*india)\b/,
  },
  {
    label: 'furão',
    targetSize: 0.48,
    minOk: 0.35,
    maxOk: 0.62,
    pattern: /\b(ferret|furao)\b/,
  },
  {
    label: 'chinchila',
    targetSize: 0.30,
    minOk: 0.22,
    maxOk: 0.38,
    pattern: /\b(chinchilla|chinchila)\b/,
  },
  {
    label: 'ouriço',
    targetSize: 0.24,
    minOk: 0.16,
    maxOk: 0.32,
    pattern: /\b(hedgehog|ourico)\b/,
  },
  {
    label: 'arara',
    targetSize: 0.85,
    minOk: 0.62,
    maxOk: 1.05,
    wingspanTarget: 1.15,
    wingspanMinOk: 0.85,
    wingspanMaxOk: 1.4,
    pattern: /\b(macaw|arara)\b/,
  },
  {
    label: 'cacatua',
    targetSize: 0.45,
    minOk: 0.32,
    maxOk: 0.58,
    pattern: /\b(cockatoo|cacatua)\b/,
  },
  {
    label: 'papagaio',
    targetSize: 0.38,
    minOk: 0.25,
    maxOk: 0.55,
    pattern: /\b(parrot|parrots|papagaio|papagaios|loro)\b/,
  },
  {
    label: 'periquito',
    targetSize: 0.24,
    minOk: 0.16,
    maxOk: 0.34,
    pattern: /\b(budgie|parakeet|cockatiel|lovebird|periquito|calopsita)\b/,
  },
  {
    label: 'canário',
    targetSize: 0.14,
    minOk: 0.10,
    maxOk: 0.20,
    pattern: /\b(canary|canario)\b/,
  },
  {
    label: 'jabuti-gigante',
    targetSize: 1.2,
    minOk: 0.85,
    maxOk: 1.55,
    pattern: /\b((galapagos|aldabra)\s*tortoise|tartaruga\s*gigante)\b/,
  },
  {
    label: 'jabuti/tartaruga',
    targetSize: 0.32,
    minOk: 0.16,
    maxOk: 0.55,
    pattern: /\b(tortoise|terrapin|turtle|jabuti|tartaruga|cagado)\b/,
  },
  {
    label: 'iguana',
    targetSize: 1.2,
    minOk: 0.80,
    maxOk: 1.75,
    pattern: /\b(iguana)\b/,
  },
  {
    label: 'dragão-barbudo',
    targetSize: 0.48,
    minOk: 0.35,
    maxOk: 0.62,
    pattern: /\b(bearded\s*dragon|dragao\s*barbudo|pogona)\b/,
  },
  {
    label: 'camaleão',
    targetSize: 0.35,
    minOk: 0.20,
    maxOk: 0.55,
    pattern: /\b(chameleon|camaleao)\b/,
  },
  {
    label: 'lagartixa/gecko',
    targetSize: 0.22,
    minOk: 0.12,
    maxOk: 0.32,
    pattern: /\b(gecko|lagartixa)\b/,
  },

  // ===========================================================================
  // LAND MAMMALS & WILDLIFE (Mamíferos Terrestres)
  // ===========================================================================
  {
    label: 'elefante',
    targetSize: 6.0,
    minOk: 4.5,
    maxOk: 7.5,
    pattern: /\b(elephant|elephants|elefante|elefantes|loxodonta)\b/,
  },
  {
    label: 'girafa',
    targetSize: 5.2,
    minOk: 4.2,
    maxOk: 6.0,
    preferHeight: true,
    pattern: /\b(giraffe|giraffes|girafa|girafas)\b/,
  },
  {
    label: 'hipopótamo',
    targetSize: 3.8,
    minOk: 3.0,
    maxOk: 4.8,
    pattern: /\b(hippopotamus|hippo|hipopotamo)\b/,
  },
  {
    label: 'rinoceronte',
    targetSize: 3.6,
    minOk: 2.8,
    maxOk: 4.5,
    pattern: /\b(rhinoceros|rhino|rinoceronte)\b/,
  },
  {
    label: 'búfalo/bisão',
    targetSize: 3.0,
    minOk: 2.3,
    maxOk: 3.6,
    pattern: /\b(bison|buffalo|bisao|bufalo)\b/,
  },
  {
    label: 'camelo',
    targetSize: 2.9,
    minOk: 2.2,
    maxOk: 3.5,
    pattern: /\b(camel|dromedary|bactrian|camelo|dromedario)\b/,
  },
  {
    label: 'alce',
    targetSize: 2.8,
    minOk: 2.1,
    maxOk: 3.4,
    pattern: /\b(moose|elk|alce)\b/,
  },
  {
    label: 'tigre',
    targetSize: 2.5,
    minOk: 1.9,
    maxOk: 3.2,
    pattern: /\b(tiger|tigers|tigre|tigresa|panthera\s*tigris)\b/,
  },
  {
    label: 'urso-polar',
    targetSize: 2.4,
    minOk: 1.9,
    maxOk: 2.9,
    pattern: /\b(polar\s*bear|urso\s*polar)\b/,
  },
  {
    label: 'cavalo',
    targetSize: 2.4,
    minOk: 1.9,
    maxOk: 2.9,
    pattern: /\b(horse|horses|stallion|mare|foal|equus|cavalo|cavalos|egua)\b/,
  },
  {
    label: 'zebra',
    targetSize: 2.3,
    minOk: 1.9,
    maxOk: 2.7,
    pattern: /\b(zebra|zebras)\b/,
  },
  {
    label: 'vaca/touro',
    targetSize: 2.3,
    minOk: 1.8,
    maxOk: 2.8,
    pattern: /\b(cow|cows|bull|bulls|ox|cattle|calf|vaca|vacas|touro|boi|bezerro)\b/,
  },
  {
    label: 'urso-pardo',
    targetSize: 2.3,
    minOk: 1.8,
    maxOk: 2.9,
    pattern: /\b(grizzly(\s*bear)?|brown\s*bear|kodiak(\s*bear)?|urso\s*pardo)\b/,
  },
  {
    label: 'leão',
    targetSize: 2.2,
    minOk: 1.7,
    maxOk: 2.8,
    pattern: /\b(lion|lions|lioness|leao|leoa|leoes)\b/,
  },
  {
    label: 'anta',
    targetSize: 2.0,
    minOk: 1.5,
    maxOk: 2.4,
    pattern: /\b(tapir|anta)\b/,
  },
  {
    label: 'urso',
    targetSize: 2.0,
    minOk: 1.4,
    maxOk: 2.7,
    pattern: /\b(bear|bears|black\s*bear|urso|ursos|ursa)\b/,
  },
  {
    label: 'burro',
    targetSize: 1.8,
    minOk: 1.4,
    maxOk: 2.2,
    pattern: /\b(donkey|mule|burro|jumento|mula)\b/,
  },
  {
    label: 'cervo/veado',
    targetSize: 1.7,
    minOk: 1.2,
    maxOk: 2.3,
    pattern: /\b(deer|stag|buck|doe|reindeer|caribou|fawn|veado|cervo|rena)\b/,
  },
  {
    label: 'onça/leopardo',
    targetSize: 1.7,
    minOk: 1.3,
    maxOk: 2.2,
    pattern: /\b(jaguar|leopard|panther|cougar|puma|mountain\s*lion|onca(\s*pintada)?|leopardo|pantera|sucuarana)\b/,
    exclude: VEHICLE_CONTEXT_RE,
  },
  {
    label: 'lhama',
    targetSize: 1.7,
    minOk: 1.3,
    maxOk: 2.1,
    pattern: /\b(llama|alpaca|lhama)\b/,
  },
  {
    label: 'tamanduá',
    targetSize: 1.7,
    minOk: 1.1,
    maxOk: 2.2,
    pattern: /\b(anteater|tamandua)\b/,
  },
  {
    label: 'gorila',
    targetSize: 1.65,
    minOk: 1.3,
    maxOk: 1.95,
    preferHeight: true,
    pattern: /\b(gorilla|gorila|silverback)\b/,
  },
  {
    label: 'canguru',
    targetSize: 1.65,
    minOk: 1.15,
    maxOk: 2.1,
    preferHeight: true,
    pattern: /\b(kangaroo|wallaby|canguru)\b/,
  },
  {
    label: 'panda',
    targetSize: 1.6,
    minOk: 1.2,
    maxOk: 1.9,
    pattern: /\b(panda|giant\s*panda|urso\s*panda)\b/,
  },
  {
    label: 'guepardo',
    targetSize: 1.5,
    minOk: 1.2,
    maxOk: 1.9,
    pattern: /\b(cheetah|guepardo|chita)\b/,
  },
  {
    label: 'lobo',
    targetSize: 1.45,
    minOk: 1.1,
    maxOk: 1.85,
    pattern: /\b(wolf|wolves|dire\s*wolf|lobo|lobos)\b/,
  },
  {
    label: 'pônei',
    targetSize: 1.4,
    minOk: 1.1,
    maxOk: 1.8,
    pattern: /\b(pony|ponies|ponei)\b/,
  },
  {
    label: 'antílope/gazela',
    targetSize: 1.4,
    minOk: 1.0,
    maxOk: 1.9,
    pattern: /\b(antelope|gazelle|impala|oryx|wildebeest|gnu|antilope|gazela)\b/,
    exclude: VEHICLE_CONTEXT_RE,
  },
  {
    label: 'orangotango',
    targetSize: 1.35,
    minOk: 1.0,
    maxOk: 1.65,
    preferHeight: true,
    pattern: /\b(orangutan|orangotango)\b/,
  },
  {
    label: 'hiena',
    targetSize: 1.35,
    minOk: 1.0,
    maxOk: 1.7,
    pattern: /\b(hyena|hiena)\b/,
  },
  {
    label: 'javali',
    targetSize: 1.35,
    minOk: 0.95,
    maxOk: 1.75,
    pattern: /\b(boar|wild\s*boar|warthog|javali)\b/,
  },
  {
    label: 'porco',
    targetSize: 1.25,
    minOk: 0.85,
    maxOk: 1.65,
    pattern: /\b(pig|pigs|hog|piglet|porco|porca|porcos|suino)\b/,
  },
  {
    label: 'ovelha',
    targetSize: 1.2,
    minOk: 0.85,
    maxOk: 1.55,
    pattern: /\b(sheep|ewe|lamb|bighorn|ovelha|ovelhas|carneiro|cordeiro)\b/,
  },
  {
    label: 'cabra',
    targetSize: 1.15,
    minOk: 0.80,
    maxOk: 1.50,
    pattern: /\b(goat|goats|ibex|cabra|bode|cabrito)\b/,
  },
  {
    label: 'chimpanzé',
    targetSize: 1.15,
    minOk: 0.85,
    maxOk: 1.45,
    preferHeight: true,
    pattern: /\b(chimpanzee|chimp|bonobo|chimpanze)\b/,
  },
  {
    label: 'capivara',
    targetSize: 1.15,
    minOk: 0.85,
    maxOk: 1.42,
    pattern: /\b(capybara|capivara)\b/,
  },
  {
    label: 'coiote/chacal',
    targetSize: 1.1,
    minOk: 0.85,
    maxOk: 1.4,
    pattern: /\b(coyote|jackal|dingo|coiote|chacal)\b/,
  },
  {
    label: 'lontra',
    targetSize: 1.05,
    minOk: 0.70,
    maxOk: 1.6,
    pattern: /\b(otter|lontra|ariranha)\b/,
  },
  {
    label: 'lince',
    targetSize: 0.95,
    minOk: 0.70,
    maxOk: 1.3,
    pattern: /\b(lynx|bobcat|caracal|lince)\b/,
  },
  {
    label: 'castor',
    targetSize: 0.90,
    minOk: 0.65,
    maxOk: 1.2,
    pattern: /\b(beaver|castor)\b/,
  },
  {
    label: 'raposa',
    targetSize: 0.85,
    minOk: 0.60,
    maxOk: 1.15,
    pattern: /\b(fox|foxes|raposa|raposas)\b/,
  },
  {
    label: 'coala',
    targetSize: 0.75,
    minOk: 0.55,
    maxOk: 0.92,
    pattern: /\b(koala|coala)\b/,
  },
  {
    label: 'guaxinim/texugo',
    targetSize: 0.72,
    minOk: 0.50,
    maxOk: 0.95,
    pattern: /\b(raccoon|badger|wolverine|guaxinim|texugo|quati)\b/,
  },
  {
    label: 'macaco',
    targetSize: 0.70,
    minOk: 0.40,
    maxOk: 1.1,
    pattern: /\b(monkey|monkeys|baboon|macaque|capuchin|lemur|macaco|macacos|sagui|mico|primata)\b/,
  },
  {
    label: 'porco-espinho',
    targetSize: 0.70,
    minOk: 0.50,
    maxOk: 0.95,
    pattern: /\b(porcupine|porco\s*espinho)\b/,
  },
  {
    label: 'preguiça',
    targetSize: 0.65,
    minOk: 0.45,
    maxOk: 0.88,
    pattern: /\b(sloth|preguica|bicho\s*preguica)\b/,
  },
  {
    label: 'gambá',
    targetSize: 0.60,
    minOk: 0.40,
    maxOk: 0.85,
    pattern: /\b(skunk|opossum|possum|gamba)\b/,
  },
  {
    label: 'tatu',
    targetSize: 0.55,
    minOk: 0.35,
    maxOk: 0.95,
    pattern: /\b(armadillo|tatu)\b/,
  },
  {
    label: 'esquilo',
    targetSize: 0.35,
    minOk: 0.22,
    maxOk: 0.52,
    pattern: /\b(squirrel|chipmunk|esquilo)\b/,
  },
  {
    label: 'morcego',
    targetSize: 0.16,
    minOk: 0.08,
    maxOk: 0.30,
    wingspanTarget: 0.38,
    wingspanMinOk: 0.22,
    wingspanMaxOk: 1.2,
    pattern: /\b(vampire\s*bat|fruit\s*bat|flying\s*fox|bat|bats|morcego|morcegos)\b/,
    exclude: /\b(baseball|cricket|tennis|ping\s*pong|batman)\b/,
  },
  {
    label: 'rato',
    targetSize: 0.24,
    minOk: 0.14,
    maxOk: 0.38,
    pattern: /\b(rat|rats|ratazana|rato|ratos)\b/,
  },
  {
    label: 'camundongo',
    targetSize: 0.11,
    minOk: 0.07,
    maxOk: 0.16,
    pattern: /\b(mouse|mice|camundongo)\b/,
  },

  // ===========================================================================
  // BIRDS (Aves)
  // ===========================================================================
  {
    label: 'avestruz',
    targetSize: 2.3,
    minOk: 1.8,
    maxOk: 2.8,
    preferHeight: true,
    pattern: /\b(ostrich|avestruz)\b/,
  },
  {
    label: 'ema/casuar',
    targetSize: 1.6,
    minOk: 1.2,
    maxOk: 1.9,
    preferHeight: true,
    pattern: /\b(emu|cassowary|rhea|ema|casuar)\b/,
  },
  {
    label: 'pavão',
    targetSize: 1.5,
    minOk: 1.0,
    maxOk: 2.2,
    pattern: /\b(peacock|peafowl|pavao)\b/,
  },
  {
    label: 'cisne/pelicano',
    targetSize: 1.35,
    minOk: 0.95,
    maxOk: 1.8,
    wingspanTarget: 2.1,
    wingspanMinOk: 1.6,
    wingspanMaxOk: 2.6,
    pattern: /\b(swan|pelican|stork|heron|crane|albatross|cisne|pelicano|cegonha|garca|albatroz)\b/,
  },
  {
    label: 'flamingo',
    targetSize: 1.25,
    minOk: 0.95,
    maxOk: 1.55,
    preferHeight: true,
    pattern: /\b(flamingo)\b/,
  },
  {
    label: 'peru',
    targetSize: 0.95,
    minOk: 0.65,
    maxOk: 1.25,
    pattern: /\b(turkey|peru)\b/,
  },
  {
    label: 'águia/falcão',
    targetSize: 0.78,
    minOk: 0.50,
    maxOk: 1.05,
    wingspanTarget: 1.95,
    wingspanMinOk: 1.45,
    wingspanMaxOk: 2.6,
    pattern: /\b(eagle|bald\s*eagle|golden\s*eagle|condor|vulture|hawk|falcon|osprey|aguia|condor|urubu|abutre|gaviao|falcao)\b/,
  },
  {
    label: 'coruja',
    targetSize: 0.42,
    minOk: 0.25,
    maxOk: 0.65,
    wingspanTarget: 1.15,
    wingspanMinOk: 0.80,
    wingspanMaxOk: 1.55,
    pattern: /\b(owl|owls|coruja|mocho)\b/,
  },
  {
    label: 'corvo/gaivota',
    targetSize: 0.48,
    minOk: 0.30,
    maxOk: 0.68,
    wingspanTarget: 1.1,
    wingspanMinOk: 0.78,
    wingspanMaxOk: 1.45,
    pattern: /\b(crow|raven|seagull|gull|magpie|corvo|gralha|gaivota)\b/,
  },
  {
    label: 'tucano',
    targetSize: 0.55,
    minOk: 0.40,
    maxOk: 0.70,
    pattern: /\b(toucan|tucano)\b/,
  },
  {
    label: 'pato/ganso',
    targetSize: 0.62,
    minOk: 0.40,
    maxOk: 0.95,
    wingspanTarget: 1.1,
    wingspanMinOk: 0.75,
    wingspanMaxOk: 1.5,
    pattern: /\b(duck|mallard|goose|geese|pato|pata|marreco|ganso)\b/,
  },
  {
    label: 'galinha/galo',
    targetSize: 0.48,
    minOk: 0.32,
    maxOk: 0.66,
    pattern: /\b(chicken|rooster|hen|chick|galinha|galo|frango|pintinho)\b/,
  },
  {
    label: 'pombo',
    targetSize: 0.33,
    minOk: 0.22,
    maxOk: 0.46,
    wingspanTarget: 0.65,
    wingspanMinOk: 0.45,
    wingspanMaxOk: 0.85,
    pattern: /\b(pigeon|dove|pombo|pomba)\b/,
  },
  {
    label: 'beija-flor',
    targetSize: 0.10,
    minOk: 0.06,
    maxOk: 0.16,
    pattern: /\b(hummingbird|beija\s*flor|colibri)\b/,
  },
  {
    label: 'pardal/passarinho',
    targetSize: 0.16,
    minOk: 0.10,
    maxOk: 0.24,
    pattern: /\b(sparrow|robin|finch|swallow|bluejay|cardinal|kingfisher|pardal|andorinha|bem\s*te\s*vi|sabia)\b/,
  },
  {
    label: 'pássaro',
    targetSize: 0.35,
    minOk: 0.15,
    maxOk: 0.75,
    wingspanTarget: 0.75,
    wingspanMinOk: 0.40,
    wingspanMaxOk: 1.4,
    pattern: /\b(bird|birds|passaro|passaros|passarinho|ave|aves|pajaro|oiseau)\b/,
  },

  // ===========================================================================
  // REPTILES & AMPHIBIANS (Répteis & Anfíbios)
  // ===========================================================================
  {
    label: 'crocodilo-marinho',
    targetSize: 4.8,
    minOk: 3.5,
    maxOk: 6.2,
    pattern: /\b(saltwater\s*crocodile|nile\s*crocodile|crocodilo\s*marinho)\b/,
  },
  {
    label: 'crocodilo/jacaré',
    targetSize: 3.6,
    minOk: 2.2,
    maxOk: 5.2,
    pattern: /\b(crocodile|alligator|caiman|gharial|crocodilo|jacare)\b/,
  },
  {
    label: 'dragão-de-komodo',
    targetSize: 2.5,
    minOk: 1.8,
    maxOk: 3.1,
    pattern: /\b(komodo(\s*dragon)?|dragao\s*de\s*komodo)\b/,
  },
  {
    label: 'sucuri/píton',
    targetSize: 4.5,
    minOk: 2.5,
    maxOk: 7.0,
    pattern: /\b(anaconda|sucuri|python|reticulated\s*python|burmese\s*python|jiboia|boa\s*constrictor)\b/,
  },
  {
    label: 'cobra/serpente',
    targetSize: 1.6,
    minOk: 0.70,
    maxOk: 3.0,
    pattern: /\b(snake|snakes|cobra|cobras|viper|rattlesnake|mamba|serpente|cascavel|jararaca)\b/,
    exclude: VEHICLE_CONTEXT_RE,
  },
  {
    label: 'lagarto',
    targetSize: 0.55,
    minOk: 0.25,
    maxOk: 1.25,
    pattern: /\b(lizard|monitor\s*lizard|skink|lagarto|calango|teiú|teiu)\b/,
  },
  {
    label: 'axolote/salamandra',
    targetSize: 0.24,
    minOk: 0.14,
    maxOk: 0.36,
    pattern: /\b(axolotl|axolote|salamander|newt|salamandra)\b/,
  },
  {
    label: 'sapo/rã',
    targetSize: 0.10,
    minOk: 0.05,
    maxOk: 0.20,
    pattern: /\b(frog|frogs|toad|toads|treefrog|bullfrog|sapo|sapos|perereca)\b/,
  },

  // ===========================================================================
  // ARTHROPODS & INSECTS (Aranhas, Escorpiões, Insetos)
  // ===========================================================================
  {
    label: 'tarântula',
    targetSize: 0.14,
    minOk: 0.08,
    maxOk: 0.24,
    pattern: /\b(tarantula|bird\s*eater|caranguejeira)\b/,
  },
  {
    label: 'aranha',
    targetSize: 0.06,
    minOk: 0.02,
    maxOk: 0.14,
    pattern: /\b(spider|spiders|widow\s*spider|aranha|aranhas|aracnideo)\b/,
  },
  {
    label: 'escorpião',
    targetSize: 0.12,
    minOk: 0.05,
    maxOk: 0.22,
    pattern: /\b(scorpion|escorpiao)\b/,
  },
  {
    label: 'borboleta/mariposa',
    targetSize: 0.09,
    minOk: 0.04,
    maxOk: 0.18,
    pattern: /\b(butterfly|butterflies|moth|monarch|borboleta|borboletas|mariposa)\b/,
  },
  {
    label: 'libélula',
    targetSize: 0.09,
    minOk: 0.05,
    maxOk: 0.14,
    pattern: /\b(dragonfly|damselfly|libelula)\b/,
  },
  {
    label: 'louva-a-deus/grilo',
    targetSize: 0.07,
    minOk: 0.03,
    maxOk: 0.14,
    pattern: /\b(mantis|praying\s*mantis|grasshopper|locust|cricket|cicada|louva\s*a\s*deus|gafanhoto|grilo|cigarra)\b/,
  },
  {
    label: 'besouro',
    targetSize: 0.04,
    minOk: 0.015,
    maxOk: 0.10,
    pattern: /\b(beetle|stag\s*beetle|scarab|ladybug|firefly|besouro|escaravelho|joaninha|vagalume)\b/,
    exclude: VEHICLE_CONTEXT_RE,
  },
  {
    label: 'abelha/vespa',
    targetSize: 0.025,
    minOk: 0.012,
    maxOk: 0.055,
    pattern: /\b(bee|bees|bumblebee|honeybee|wasp|hornet|abelha|abelhas|vespa|marimbondo)\b/,
  },
  {
    label: 'formiga',
    targetSize: 0.015,
    minOk: 0.005,
    maxOk: 0.035,
    pattern: /\b(ant|ants|formiga|formigas)\b/,
  },
  {
    label: 'inseto',
    targetSize: 0.04,
    minOk: 0.015,
    maxOk: 0.12,
    pattern: /\b(insect|insects|inseto|insetos|mosquito|cockroach|barata|centipede|centopeia)\b/,
  },
];

export interface AnimalMatchResult {
  spec: AnimalSizeSpec;
  targetSize: number;
  minOk: number;
  maxOk: number;
  measured: number;
  axisLabel: 'comprimento' | 'altura' | 'envergadura' | 'dimensão';
}

function resolveMeasurement(boundsSize: Vec3, spec: AnimalSizeSpec): Omit<AnimalMatchResult, 'spec'> | null {
  const sx = Math.abs(boundsSize[0] || 0);
  const sy = Math.abs(boundsSize[1] || 0);
  const sz = Math.abs(boundsSize[2] || 0);
  const maxDim = Math.max(sx, sy, sz);
  const maxHoriz = Math.max(sx, sz);
  const minHoriz = Math.min(sx, sz);
  if (maxDim <= 1e-5) return null;

  // Detect flying / spread-wings posture when species supports distinct wingspan vs body size.
  if (
    spec.wingspanTarget !== undefined &&
    maxHoriz > sy * 1.35 &&
    maxHoriz > minHoriz * 1.45
  ) {
    return {
      targetSize: spec.wingspanTarget,
      minOk: spec.wingspanMinOk ?? spec.wingspanTarget * 0.72,
      maxOk: spec.wingspanMaxOk ?? spec.wingspanTarget * 1.35,
      measured: maxHoriz,
      axisLabel: 'envergadura',
    };
  }

  if (spec.preferHeight && sy >= maxHoriz * 0.85) {
    return {
      targetSize: spec.targetSize,
      minOk: spec.minOk,
      maxOk: spec.maxOk,
      measured: sy,
      axisLabel: 'altura',
    };
  }

  return {
    targetSize: spec.targetSize,
    minOk: spec.minOk,
    maxOk: spec.maxOk,
    measured: maxDim,
    axisLabel: maxDim === sy && sy > maxHoriz * 1.15 ? 'altura' : 'comprimento',
  };
}

function matchSpecInText(
  normalizedText: string,
  rawLower: string,
  hasVehicleHints: boolean,
  hasAnimalHints: boolean,
): AnimalSizeSpec | null {
  if (!normalizedText) return null;
  for (const spec of ANIMAL_SIZE_SPECS) {
    if (spec.pattern.test(normalizedText)) {
      if (spec.exclude && spec.exclude.test(normalizedText)) {
        // Only reject homonyms (e.g. jaguar/mustang/beetle/cobra) when vehicle hints exist and no animal hints exist
        if (hasVehicleHints && !hasAnimalHints) continue;
        // Hard exclusions (like "sealed", "navy seal", "baseball bat", "batman")
        if (/\b(sealed|sealing|navy\s*seal|baseball|cricket|tennis|ping\s*pong|batman)\b/.test(normalizedText)) {
          continue;
        }
      }
      return spec;
    }
  }
  if (FROG_ACCENTED_RE.test(rawLower)) {
    return ANIMAL_SIZE_SPECS.find((s) => s.label === 'sapo/rã') ?? null;
  }
  return null;
}

const HARD_ANIMAL_SCENE_ENV_RE =
  /\b(city|cidade|town|village|vila|building|predio|castle|castelo|dungeon|stadium|estadio|arena|terrain|terreno|map|mapa|level|fase|stage|cenario|environment|interior|zoo|aquarium|aquario|terrarium|terrario|diorama|enclosure|habitat|museum|museu|pack|collection|showcase|showroom|street|rua|road|estrada|highway|garage|garagem|warehouse|galpao|room|sala)\b/i;

export function detectAnimalSizeSpec(
  boundsSize: Vec3,
  options?: {
    fileName?: string;
    extraNames?: string[];
    boneCount?: number;
    environmentRe?: RegExp;
  },
): AnimalMatchResult | null {
  const fileRaw = (options?.fileName || '').toLowerCase();
  const fileNorm = normalizeAnimalSearchText(options?.fileName || '');
  const extraRaw = (options?.extraNames || []).join(' ').toLowerCase();
  const extraNorm = (options?.extraNames || []).map(normalizeAnimalSearchText).join(' ').trim();

  // Never shrink an entire map, aquarium, zoo, diorama, or building scene down to one animal.
  if (HARD_ANIMAL_SCENE_ENV_RE.test(fileNorm)) return null;

  const combinedNorm = `${fileNorm} ${extraNorm}`.trim();
  const hasVehicleHints = VEHICLE_CONTEXT_RE.test(combinedNorm);
  const hasAnimalHints = ANIMAL_CONTEXT_RE.test(combinedNorm) || (options?.boneCount ?? 0) >= 6;

  // Prefer matching the filename first (even with habitat adjectives like "forest wolf", "house cat", "barn owl").
  const fileMatch = matchSpecInText(fileNorm, fileRaw, hasVehicleHints, hasAnimalHints);
  if (fileMatch) {
    const measured = resolveMeasurement(boundsSize, fileMatch);
    return measured ? { spec: fileMatch, ...measured } : null;
  }

  // When filename is a broader environment (e.g. forest_scene.glb, mountain_park.glb), don't match internal props.
  if (options?.environmentRe && options.environmentRe.test(fileNorm)) return null;

  // Fallback to internal mesh/armature/material/animation names (e.g., Sketchfab "scene.glb")
  // Skip only if internal names clearly belong to a whole city/level/building environment.
  if (!HARD_ANIMAL_SCENE_ENV_RE.test(extraNorm)) {
    const extraMatch = matchSpecInText(extraNorm, extraRaw, hasVehicleHints, hasAnimalHints);
    if (extraMatch) {
      const measured = resolveMeasurement(boundsSize, extraMatch);
      return measured ? { spec: extraMatch, ...measured } : null;
    }
  }

  return null;
}
