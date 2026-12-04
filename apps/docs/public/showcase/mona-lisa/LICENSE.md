# Mona Lisa

"Mona Lisa" (La Gioconda) by Leonardo da Vinci, c. 1503-1506, Musée du Louvre,
Paris. The painting is in the **public domain** (the artist died in 1519).

Source: Wikimedia Commons, "Mona Lisa, by Leonardo da Vinci, from C2RMF retouched.jpg"
(https://commons.wikimedia.org/wiki/File:Mona_Lisa,_by_Leonardo_da_Vinci,_from_C2RMF_retouched.jpg),
a high-resolution scan published by the Centre de Recherche et de Restauration
des Musées de France (C2RMF). Wikimedia Commons marks it public domain
(public domain in its source country and in the United States).

`mona-lisa.jpg` is a 1718×2560 progressive JPEG (quality 85) downscale of the 3840 px wide version of that file, made so the demo stays a modest download. The composition is unchanged.

Derived files, made for the Motion SDK "Mona Lisa" demo:

- `painting.glb`: the painting as a flat rectangle with two almond-shaped
  eye-socket openings cut out (generated with the TypeScript modelling kit).
- `eye-l.jpg`, `eye-r.jpg`: eyeball textures. The front of each sphere carries
  the matching eye from the painting (spherical projection); outside the
  socket the texture blends into a blurred sample of the socket rim, so the
  eyeball can turn without showing the bright skin at the inner corners.

The gilded frame, eyelids and catchlights are original geometry generated in
`examples/ts/mona-lisa-eyes.ts`.
