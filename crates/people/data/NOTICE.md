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

The tables of `src/survey.rs` are least-squares fits made on the public working databases of the 2012 Anthropometric Survey of U.S. Army Personnel (ANSUR II, NATICK/TR-15/007), a work
of the United States Government, in the public domain. No line of anyone in it is kept.
