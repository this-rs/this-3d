`face.bin` is made by `examples/pack.rs` from the shapes of [ICT-FaceKit](https://github.com/ICT-VGL/ICT-FaceKit) (its neutral head, the first 64 of its 100 modes of
identity, its 53 expressions): the same shapes, in metres, rounded to a thousandth of a millimetre, without the eyeballs, the lashes and the tears.

> MIT License
>
> Copyright (c) 2020 USC Institute for Creative Technologies
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software
> without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
> persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
> PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

`body.bin` is made by `examples/pack_body.rs` from [Momentum Human Rig](https://github.com/facebookresearch/MHR) (its mean body at the second level of detail, the first twenty of
its ways of differing for the body and its five for the hands, its skin weights brought onto 53 joints): the same shapes, in metres, without the head. Copyright (c) Meta
Platforms, Inc. and affiliates, licensed under the Apache License, Version 2.0: `LICENSE-Apache-2.0.txt`. The shapes were cut, rounded and re-rigged as said above.

`flesh.bin` is made by `examples/pack_flesh.rs` from the same Momentum Human Rig: its joints, its skin weights and its corrective shapes were posed about three thousand times, and what our own bones lack
of its skin was fitted, joint by joint. None of its files is kept: only those fits. Same copyright, same license.

`anatomy.bin` tells three numbers for each point of the left half of a skin: how high what is under it stands, how thick the muscles are, and which is met first. They were measured on
BodyParts3D, version 4.0: "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International" (https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html). Its
bones and muscles were moved onto our ordinary body (an arm with the skin of an arm, a trunk with that of a trunk), looked at along the normals of its skin, made alike on both sides, and evened where
one muscle meets another. The latissimus dorsi, which it lacks, was added. None of its meshes is kept: only those three numbers. The program that did it is not in this repository yet.

The tables of `src/survey.rs` are least-squares fits made on the public working databases of the 2012 Anthropometric Survey of U.S. Army Personnel (ANSUR II, NATICK/TR-15/007), a work
of the United States Government, in the public domain. No line of anyone in it is kept.
