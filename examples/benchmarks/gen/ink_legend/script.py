"""Narration beats (original wording), each timed to a window of the source's voiceover."""
# (start, end, caption chunks separated by " / ")
LINES = [
    (0.00, 2.24, "No army / could topple / the empire,"),
    (2.50, 5.64, "so a kingdom / sent a girl / from the village / instead."),
    (6.22, 8.02, "One slip / and she dies."),
    (8.74, 12.18, "Her king / lost the war / and became / his rival's servant."),
    (12.82, 14.54, "The rival's / old general / saw it coming."),
    (15.14, 16.04, "Kill him now!"),
    (16.44, 16.92, "He refused."),
    (17.48, 18.84, "When the rival / fell ill,"),
    (19.16, 22.80, "her king / tasted his stool / to read / the illness."),
    (23.62, 25.16, "Good news. / You'll recover."),
    (25.16, 29.56, "Disgusted / but touched, / the rival / let him go home."),
    (30.16, 32.60, "At home, / the king / slept on sticks"),
    (32.60, 35.20, "and tasted / bitter bile / every dawn"),
    (35.20, 37.08, "to keep / his anger fresh."),
    (37.62, 39.12, "Then he found / the perfect tool."),
    (39.58, 41.34, "A girl / washing silk,"),
    (41.78, 44.52, "so lovely / the fish / forgot to swim."),
    (45.06, 46.18, "Three years / of lessons."),
    (46.74, 49.28, "Dance. / Music. / A gliding walk."),
    (49.78, 51.42, "Her teacher / fell for her."),
    (51.84, 52.68, "She fell too."),
    (53.28, 53.94, "Duty first."),
    (53.94, 56.40, "He delivered her / to the rival / in person."),
    (57.00, 59.22, "One glance / and the rival / was lost."),
    (59.70, 62.40, "He built her / a hall / over hollow jars"),
    (62.40, 65.16, "so her steps / rang / like bells."),
    (65.54, 66.50, "He forgot the throne."),
    (67.08, 69.34, "The general / begged him / a final time."),
    (69.42, 71.26, "She will / be our ruin!"),
    (71.60, 73.14, "The rival / handed him a blade"),
    (73.14, 75.08, "and told him / to die."),
    (75.52, 76.24, "His last wish?"),
    (76.66, 77.66, "Set my eyes"),
    (78.24, 79.46, "over the gate"),
    (79.46, 81.68, "so I can see / the enemy / arrive."),
    (81.70, 82.46, "Ten years on,"),
    (82.46, 84.60, "they marched / through / that very gate."),
    (85.08, 87.24, "Cornered, / the rival / hid behind his sleeve"),
    (87.24, 88.52, "and chose / to die,"),
    (88.86, 91.00, "unable / to meet his general's eyes / beyond."),
    (91.52, 93.02, "As for the girl / behind it all?"),
    (93.62, 95.68, "One story: / her king / had her drowned,"),
    (96.10, 97.42, "too dangerous / to keep."),
    (98.02, 99.68, "Others say / her teacher / came back"),
    (99.68, 101.62, "and they rowed away / together."),
    (102.26, 103.72, "They called her / Xi Shi."),
]

def chunks():
    """(t0, t1, text): chunk times split the line's window by character count."""
    out = []
    for i, (a, b, text) in enumerate(LINES):
        parts = [p.strip() for p in text.split("/")]
        w = [len(p) + 4 for p in parts]
        tot = sum(w)
        t = a
        nxt = LINES[i + 1][0] if i + 1 < len(LINES) else b + 1.0
        for k, (p, ww) in enumerate(zip(parts, w)):
            t1 = t + (b - a) * ww / tot
            end = t1 if k < len(parts) - 1 else min(nxt, b + 0.45)
            out.append((round(t, 3), round(end, 3), p))
            t = t1
    return out
