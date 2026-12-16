// "What's new" pop-up: shown once per update, the first time someone opens
// the site after it changes. Each browser remembers the last APP_VERSION it
// showed (localStorage), so bumping APP_VERSION in bugReport.js when
// publishing makes the pop-up appear again for everyone.
//
// To update it for a new upload: bump APP_VERSION, and replace the bullets
// below with short notes on what changed.

import { APP_VERSION } from './bugReport.js';

export const WHATS_NEW = [
  'Tighter gap around each key (0.35mm, was 0.45), so keys sit centred in the base instead of leaning to one side',
  'Stronger switch socket under each key: it pushes onto the switch more easily and no longer splits, and still holds snug',
  'Even gap around every key: the cutout in the base is now the same 0.45mm all the way round, corners included. Keys are 1mm wider (19mm) to make room, and the base grows 1mm with them',
  'More room under each switch in the base (7mm, was 5.5mm), so the switch no longer touches the bottom. The base is 1.5mm taller; the keys sit exactly where they did',
  'Maker tools: a Letter set menu for caps plates. Print just the vowels, just the most-used letters, or the less-used ones, so you don\'t stock up on letters that rarely sell',
  'New key size: lower, straight-sided keys with rounder corners',
  'Smoother emoji: built at a much finer resolution, so their outlines, eyes and mouths are no longer blocky',
  'Letters now stand up from the caps: raised (embossed) 1mm by default',
  'A simpler menu: type your word, add symbols or emoji, and pick your colors. Everything else is set for you',
  'Chewy is the new default font',
  'One font for the whole set: pick it in the new Font menu at the top of "Caps in this set" and every letter changes together',
  'New font: Chewy, a soft cartoon font, in the Rounded & fun group',
  '14 new fonts, 21 in all, grouped in the font menu: heavy block and slab letters, rounded and comic ones, retro and tech ones (including a pixel font and a stencil), and a marker and a script',
  'Display piece has a Height setting: make the base and cap shorter without squashing the switch sockets (don\'t scale Z in the slicer)',
  'Display piece is built to be hit: the cap lands on the base before the switches bottom out, the recess keeps it from being knocked sideways, and it takes 9 switches (or 5) with the cap\'s weight checked against what their springs hold',
  'Maker tools: every export (base plate, caps plate, display piece) has a Preview button that shows it in the 3D view before you download anything',
  'Maker tools: Display piece. Blows a one-key keychain up to fill the print bed as two files (base and cap), with 5 real switches under the giant cap so it still presses. A logo image can go on the cap instead of the letter',
  'Maker tools caps plates are grouped by letter: all the A\'s together, then the B\'s, and so on, so they\'re easier to sort after printing',
  '3D emoji: emoji now stand up from the cap. Faces, animals and balls are rounded and bigger, simple shapes like hearts and stars are raised a little, and shading is gone so each prints in flat colors. Untick "3D emoji" for flat ones',
  'Maker tools has an "Open a design code" box at the top: paste a code from an Etsy order and the design opens, ready to export',
  'New default cap size: 15.5mm top width and 11.8mm tall (was 13.5mm and 10mm)',
  'Every letter in a font is now the same height: W, M and other wide letters are no longer smaller than the rest',
  'Caps plates over more than one plate now download as one file per plate, each centered on its bed, instead of one file that landed off the plate in Bambu Studio',
  'After a 3MF export, the app lists which color goes in each filament (for example Cow: filament 1 white, filament 2 black), so you know what to set in Bambu Studio',
  'Maker tools: export a plate of themed bases (Cow, Woodland, Navy or Snow camo) from the new Theme menu',
  'Caps plates open correctly in Bambu Studio again: every cap keeps its letter on its own filament and stays on the plate',
  'Camo and cow patterns now go into 3MF files as slicer paint, so patterned designs keep their letters on their own filament in the latest Bambu Studio',
  'Up-to-date IIID Max colors, straight from IIID Max: 55 High Speed PLA+ and 14 Classic PLA+ colors. Discontinued colors are gone',
  'Fixed for the latest Bambu Studio: 3MF files import with the letters on their own filament again (the update had put every part on filament 1). Set each filament to the color you want in Bambu Studio',
  'Maker tools are open to everyone: click "Maker tools" at the bottom of the menu for plates of bases and letter caps to print ahead of orders',
  'New Copy design code button: it gives you a short code for your whole design. Ordering on Etsy? Paste the code into the Personalization box on the listing and check out as usual',
  'Have a code already? Open the Copy design code window and use "Have a design code? Open it here" to bring the design back',
  'Pick filament colors by brand: IIID Max, Bambu Lab, Sunlu or Polymaker, every PLA color they make',
  'Arrange the side menu your way: drag the dots (⋮⋮) beside any section title',
]

const SEEN_KEY = 'keycapforge.whatsNewSeen';

export function initWhatsNew() {
  const dialog = document.getElementById('whatsNewDialog');
  if (!dialog) return;
  document.getElementById('whatsNewVersion').textContent = `Update ${APP_VERSION}`;
  const list = document.getElementById('whatsNewList');
  list.replaceChildren(...WHATS_NEW.map((text) => { const li = document.createElement('li'); li.textContent = text; return li; }));

  const markSeen = () => { try { localStorage.setItem(SEEN_KEY, APP_VERSION); } catch (e) { /* storage blocked: it just shows again next time */ } };
  document.getElementById('whatsNewClose').addEventListener('click', () => { markSeen(); dialog.close(); });
  dialog.addEventListener('cancel', markSeen); // Esc closes it too
  const link = document.getElementById('whatsNewLink');
  if (link) link.addEventListener('click', (e) => { e.preventDefault(); dialog.showModal(); });

  let seen = null;
  try { seen = localStorage.getItem(SEEN_KEY); } catch (e) { seen = null; }
  if (seen !== APP_VERSION && WHATS_NEW.length) dialog.showModal();
}
