"""Hand-written, free-form prompts for the head-to-head eval ("hard" split).

No gold solution and no reference image: they are scored on type-check pass, run, engine
validation and render success, plus an optional rubric. They lean on realistic objects
(cars, people, furniture), multi-object layouts, lighting and animation: what a person would
actually ask a scene-writing agent for.
"""
HARD = [
    "A 1960s-style two-door sports coupe in racing green on a wet cobblestone street at night, lit by a single street lamp. Low camera in front of the car, slow push-in.",
    "A yellow taxi waiting at a red light on an empty city street at dusk, with its headlights on and a pedestrian in a long coat walking across in front of it.",
    "A pickup truck loaded with wooden crates parked beside a red barn in golden-hour light. Add two trees and a fence, and a slow orbit around the truck.",
    "A person sitting on a park bench reading, a second person walking a few metres away, trees behind them, soft overcast light. Wide shot with a gentle handheld drift.",
    "A cosy reading nook: an armchair-style sofa, a floor lamp glowing warm, a small round side table with a mug of tea, and a bookshelf full of books. Evening light, slow dolly-in.",
    "A modern home office with a walnut desk, a monitor showing a blue screen, an office chair, a desk lamp and a potted plant. Top-left window light, camera at a three-quarter angle.",
    "A dining room: a long wooden table with six chairs, three people seated, a teapot, cups, and a vase of flowers in the middle. Warm light, camera slightly above.",
    "A robot waiter carrying nothing, standing next to a small round cafe table with two chairs and a cupcake on it, in a neon-lit shop at night.",
    "A rocket launch pad scene: a tall white rocket with red fins, a small gantry made from boxes, smoke particles at the base, a dawn sky. The rocket slowly rises over 6 seconds.",
    "A toy village on a green hill: five small houses with different coloured roofs, a windmill whose sails turn, and a pine tree forest behind. Camera orbits once.",
    "A lighthouse on a rocky coast at night sweeping a warm light, waves suggested with a blue reflective plane, stars above. Slow crane-up.",
    "A city intersection at night: four cars (two with headlights on), two street lamps, a hydrant, and tall lit skyscrapers behind. One car drives through the junction.",
    "A snowman with a red scarf and a top hat in a snowy field, pine trees behind, falling snow particles, a person in a green jacket waving next to it.",
    "A product shot of a glossy red sports car on a round white podium in a dark studio with a rim light, the car turning slowly, with the title \"VELOCE\" above it.",
    "A product shot of a gold trophy cup on a dark podium with a spotlight and a slow turntable spin.",
    "A person standing with arms crossed in front of a food truck (a van with a serving window and an awning), string lights above, dusk.",
    "A skate park corner made of boxes: a quarter pipe, a rail, a person mid-walk, and two traffic cones. Sunny afternoon, handheld camera.",
    "A child's bedroom: a bed with a blue duvet, a bookshelf, a desk lamp that is on, a toy robot on the floor and a rug (a flat cylinder). Night light mood.",
    "A bus stop on a rainy evening: a bench, a bus pulling in along the kerb, two people waiting with their arms crossed, a street lamp glowing. Wet reflective road, cool colours.",
    "A rooftop garden: potted plants and cactus in rows, a bench, a small table with a mug, a person sitting, with the skyline of boxes in the distance at sunset.",
    "A space station corridor made from boxes with glowing strip lights, a robot walking towards the camera, a window showing a ringed planet outside.",
    "A pirate-ship-style wooden dock with barrels, crates, a lighthouse in the distance and a person waving, in misty morning light.",
    "A realistic sedan from the front three-quarter view in silver, with headlights, wheels with chrome hubs, side mirrors and a licence plate, parked on asphalt in soft overcast light.",
    "A realistic standing person, 1.75 m tall, with a head, neck, torso, two jointed arms and legs with hands and shoes, wearing a navy suit and red tie, on a plain grey studio floor, front view.",
]
