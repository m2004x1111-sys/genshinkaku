# Third-party notices

## edge-tts Sec-MS-GEC v2 implementation

`src/lib/tts-auth.js` adapts the Sec-MS-GEC v2 algorithm from
[`edge-tts`'s `drm.py` at commit `5f9b7e4`](https://github.com/rany2/edge-tts/blob/5f9b7e4/src/edge_tts/drm.py),
contributed by rany, HarryXiaoCN, and the edge-tts contributors in
[pull request #492](https://github.com/rany2/edge-tts/pull/492).

Upstream project: <https://github.com/rany2/edge-tts>

This adapted module is licensed under the GNU Lesser General Public License,
version 3 (SPDX: `LGPL-3.0-only`). The upstream license applies LGPLv3 to
`drm.py`; its separate MIT exception for `srt_composer.py` does not apply here.
The original algorithm has been translated from Python to JavaScript, uses
synchronous SHA-256, and uses `Math.imul` for exact 32-bit CS64 multiplication.
These changes were made in 2026 for use in browsers and Node.js without new
runtime dependencies.

The complete license texts are included in:

- [GNU LGPL version 3](LICENSES/edge-tts-LGPL-3.0.txt)
- [GNU GPL version 3](LICENSES/GPL-3.0.txt), incorporated by the LGPL

Retain this notice and both license texts when redistributing this module or
builds containing it, and provide its corresponding source under the LGPL.
The module is present in this repository in editable source form; the frontend
can be rebuilt with `npm install` followed by `npm run build` after replacing or
modifying it.

The Microsoft copyright string inside the module is an exact byte sequence
required as input to the token protocol. It is not an additional license grant.
