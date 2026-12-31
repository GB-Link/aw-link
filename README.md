# AW Link

Play **Advance Wars** and **Advance Wars 2** online with up to four players, on a real Game Boy Advance or in your browser, and draw, keep and share your own maps.

## What you need

- Advance Wars or Advance Wars 2 from the USA or Europe, or the Japanese Game Boy Wars Advance 1+2, which has both games. Everyone who plays together needs the same game, but copies from different regions play together here.
- To play on a Game Boy Advance: a GB-Link adapter with firmware 3.0.2 or newer (https://gblink.io/), a Game Boy Advance link cable, and Chrome, Edge or Firefox 151 or newer.
- To play in the browser: your own copy of the game as a ROM file, and its save file if you have one.

## Play online

1. Open **Online Link**. Press **Connect via USB** for a GB-Link, or **Play in Browser**.
2. Choose your game. With Game Boy Wars Advance 1+2, Advance Wars is the first game and Advance Wars 2 the second.
3. Create a session and give its number to the other players, or enter the number they gave you. For three or four players, set the number of players before you create it.
4. When everyone is there, press **Start**. Do this before you open the link menu in the game.
5. In the game, choose Link Mode, then Multi-Pak. Once everyone is listed, player 1 presses START.

Your games stay on the same setup screens, also with copies from different regions, and everyone can press buttons at any time. Your button presses take effect a moment later than usual, because the other games wait for them too.

A match on a custom map takes about half a minute to start, because the map goes to the other players first.

American, European and Japanese copies of the same game can play together. Only leave out the 4-player map Battle Cube in Advance Wars when a European copy plays with an American or Japanese one: the European game has a different version of it.

## Design maps

**Design Maps** copies the maps you make in the game's map designer to the page, lets you draw new ones, and puts maps from the page into your game.

**Get a map from your game**

1. Connect your GB-Link or load your game in the browser.
2. Press **Get a map** (with a GB-Link, choose which game you have).
3. In the game, open Link Mode (Link in Advance Wars 2), then Trade Maps. Press START when the page says so.
4. Pick the map in the game. It appears under **My Maps**.

**Put a map into your game**

1. Press **Send to game** on the map.
2. In the game, open Trade Maps and press START when the page says so.
3. Pick the place to save it in. A map that is already there is replaced.

A map only fits the game it was made in: Advance Wars maps don't go into Advance Wars 2, or the other way round.

**Draw maps on the page**

- **New map** starts an empty map, and **Edit** changes one you have. Choose a terrain or a unit and paint with the mouse or a finger.
- **Fill** changes a whole area at once. **Mirror** paints the other half of the map along with yours, so both sides stay fair.
- Coasts, roads, rivers and pipes take the right shape by themselves. The line above the map tells you what is still missing before the map can be played.
- With a keyboard, the arrow keys move over the map and Enter paints. Ctrl+Z takes a step back.
- **Save** keeps the map under **My Maps**. **Save as new map** keeps the old one too.
- The **Example Maps** are ready to play, some with armies already on the map. Add one to your maps to send it to your game or to change it.

**Keep and share maps**

- The pencil next to a map's name renames it. A name has at most 12 characters.
- **Download** saves a map as a file, `.aw1map` or `.aw2map`. It holds the map just as the game keeps it in its save. **Add map files** brings files back, or drop them on the page.
- **Copy link** gives you a link with the map in it. Whoever opens it sees the map and can add it to their own. The map is in the link itself, not on a server, so the link always shows the map as it was when you copied it.
- The page keeps your maps in this browser. Download the ones you don't want to lose.

## Playing in the browser

- The arrow keys move. X is A, Z is B, A and S are L and R, Enter is Start and Space is Select. Game controllers work too, and phones and tablets show buttons on the screen.
- The browser keeps your game and its progress. **Download save** saves your progress as a file; a dot on the button means the game has saved since your last download.
- While the link is on, the game can't be changed, reset, given another save or closed.
- **Pop out** moves the game into a window of its own, and **Back to page** brings it back. Closing the window brings it back too. Phones and tablets always play in the page.

## The art of the page

- The page shows its maps, buildings and units as 3D models at first. Once you have opened Advance Wars or Advance Wars 2 with **Play in Browser**, it shows the game's real pictures instead. It takes them from your ROM, which stays in your browser: nothing is uploaded, and no art of the games comes with this page.
- With both games there, the page uses the art of Advance Wars. **Page Art** at the bottom of the menu switches between the 3D models, Advance Wars and Advance Wars 2.
- Maps are always shown in the art of the game they are for, in the lists and in the editor. A map of a game you haven't opened is shown with the 3D models.
- Removing a game from the browser takes its art away too.
- Every map can be seen in 3D: press **3D** on its picture, or switch between **2D** and **3D** in the large view and in the editor. Turn and zoom it with the mouse or your fingers, and click a ground unit to see it move and attack. This is always there, also with the art of your ROM.

## Run it yourself

```bash
npm ci
npx ng serve
```

`npx ng build` builds the site into `dist/`. The address of the server that connects the players is in `src/environments/`.

The emulator in `public/emulator/` is built with `emulator/build.sh`, which needs podman.

## Credits

- AW Link is built on Celio Link by Essometer: https://github.com/Celio-Link/Celio-Client
- The emulator is mGBA, under the Mozilla Public License 2.0: https://mgba.io/
- The 3D models of the units, buildings and terrain are by Nova Odos, under Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/): https://sketchfab.com/novaodos. What was changed for this page is in `public/art/LICENSE.txt`.
- Fonts, under the SIL Open Font License: Lilita One by Juan Montoreano, Jersey 15 by the Soft Type Project

AW Link is under the GNU General Public License 3.0, see `LICENSE.txt`. It is not affiliated with Nintendo or Intelligent Systems.
