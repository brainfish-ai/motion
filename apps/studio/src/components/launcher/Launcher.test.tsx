import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Launcher } from "./Launcher";

it("opens on a prompt, four starters and an empty recent list, with scenes tucked away", () => {
  const html = renderToStaticMarkup(<Launcher />);
  expect(html).toContain('aria-label="Describe a game"');
  for (const name of ["Street Tennis", "Tower Siege", "Kart Arena", "Domino Puzzler"]) {
    expect(html).toContain(`aria-label="New ${name} game"`);
  }
  expect(html).toContain("No games yet");
  expect(html).toContain("Open folder");
  expect(html).toContain("Scenes and samples");
  expect(html).not.toContain("Desk Lamp");
  expect(html).not.toContain("\u2014");
});
