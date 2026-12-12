#!/usr/bin/env python3
"""Conservative static frame sums, NOT measured dynamic high-water marks.
Count ALL emitted harness/kernel/monomorphized frames (overcounts producer-only
paths). Producer/certificate call graph is nonrecursive; iteration does not add
frames. External allocator/IO and failure panic unwinding are outside producer.
WASM linear-stack frames are distinct from the VM's engine value/call stack.
"""
import json
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
report = {}
for name in ['native-debug', 'native-release']:
    source = (root/(name+'.s')).read_text()
    frames = []
    for function in source.split('.cfi_startproc')[1:]:
        function = function.split('.cfi_endproc')[0]
        # AArch64: fixed subtractions and pre-indexed stack stores.
        arm = sum(int(a)*(4096 if b else 1) for a, b in
                  re.findall(r'sub\s+sp, sp, #(\d+)(, lsl #12)?', function))
        arm += sum(map(int, re.findall(r'\[sp, #-(\d+)\]!', function)))
        # x86_64 SysV: fixed frame reservation plus saved registers.
        x86 = sum(map(int, re.findall(r'subq\s+\$(\d+),\s*%rsp', function)))
        x86 += 8*len(re.findall(r'\bpushq\s+', function))
        frames.append(arm+x86)
    if not frames or not sum(frames):
        raise ValueError('unsupported native assembly frame format')
    # Broad fixed pre-runtime stack gate, separate from 288KiB payload.
    if sum(frames) > 256*1024:
        raise ValueError('native static frame sum exceeds 256KiB bound')
    report[name] = dict(emitted_functions=len(frames), sum_bytes=sum(frames),
                        largest_frame_bytes=max(frames), bound_bytes=256*1024)
source = (root/'wasm.s').read_text()
frames = list(map(int, re.findall(r'global.get\s+__stack_pointer\s+i32.const\s+(\d+)\s+i32.sub', source)))
if not frames or sum(frames) > 16*1024:
    raise ValueError('WASM linear-stack frame sum exceeds 16KiB bound')
report['wasm'] = dict(frames=len(frames), sum_bytes=sum(frames), largest_frame_bytes=max(frames), bound_bytes=16*1024)
(root/'stack-summary.json').write_text(json.dumps(report, indent=2)+'\n')
print(json.dumps(report, indent=2))
