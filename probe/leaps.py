# Probe only: each leap of the bench is told, not only the longest. Given the trees to change.
import sys
for tree in sys.argv[1:]:
    file = tree + '/experiments/engines/plots.js'
    text = open(file).read()
    for find, put in [
        ("  let jump = 0;\n", "  let jump = 0;\n  const leaps = [];\n"),
        ("jump = Math.max(jump, await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());\n",
         "{ const ms = await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm(); leaps.push(Math.round(ms)); jump = Math.max(jump, ms); }\n"),
        ("  return {name: own.name, bytes: bytes(), whole: Math.round(whole),", "  return {leaps, name: own.name, bytes: bytes(), whole: Math.round(whole),"),
    ]:
        assert text.count(find) == 1, (file, find)
        text = text.replace(find, put)
    open(file, 'w').write(text)
