# faustprobe-web

A test site for [@grame/faustprobe](https://github.com/grame-cncm/faustprobe) in
a web page: it compiles a Faust program with
[faustwasm](https://github.com/grame-cncm/faustwasm), renders it offline and
measures it, all in the browser, with no server code.

**Try it online: <https://sletz.github.io/faustprobe-web/>**

## Run it

```sh
npm install
npm start          # http://localhost:8090
```

`npm start` is a plain static server (`python3 -m http.server`). There is no
build step: the import map of `index.html` resolves `@grame/faustwasm` and
`@grame/faustprobe` to `node_modules/`, and the page loads libfaust from
`node_modules/@grame/faustwasm/libfaust-wasm/` (`.js`, `.wasm`, and the `.data`
file that holds the Faust libraries, about 7 MB in all).

## What it shows

Write a program or pick an example, set its controls, then:

| tab | faustprobe API | what it does |
| :--- | :--- | :--- |
| Measure | `measure()` | peak, RMS, DC, finite samples per output, descriptors (`lufs`, `true-peak`, `centroid`, `decay:30`...), bargraphs, a waveform, and **Listen** to the rendered window (Web Audio, limited to ±1) |
| Frequency response | `runInMemory(... --freqresp)` | magnitude in dB on a log axis, and the linearity checks; a non-linear program is refused with the reason |
| Sweep | `runInMemory(... --sweep --reduce)` | one control from its minimum to its maximum, reduced to `rms`, `peak`, `f0`, `dc` or `energy` |
| Checks | `runInMemory(... --check all)` | block size independence, reset, determinism, declared width |
| Diagram | `runInMemory(... --svg)` | the block diagrams, read from the files the command wrote in memory; click a block to open its sub-diagram |
| Command line | `runInMemory()` | any `faustprobe` arguments over the program as `prog.dsp` |

The examples cover the cases worth seeing: an oscillator, a resonant lowpass
(linear: it has a frequency response), a stereo reverb, a gated note (the
button is held down for the whole render), a soft clipper (refused by
`--freqresp`), an unstable feedback loop and a compile error.

## How it uses faustprobe

```js
import { instantiateFaustModuleFromFile, LibFaust, FaustCompiler } from '@grame/faustwasm/dist/esm/index.js';
import { ProbeCompiler, Probe, measure, runInMemory } from '@grame/faustprobe';

const module = await instantiateFaustModuleFromFile('./node_modules/@grame/faustwasm/libfaust-wasm/libfaust-wasm.js');
const compiler = new ProbeCompiler(new FaustCompiler(new LibFaust(module)));

// The controls of a program, to build the sliders.
const probe = Probe.instantiate(await compiler.compile('dsp', code, { double: true }), 48000);
probe.controls.list();

// A measure, samples kept for the plot and Listen.
await measure(compiler, { code, sampleRate: 48000, frames: 48000, input: 'white',
                          set: { '/dsp/cutoff': 1000 }, describe: 'lufs,true-peak', keepSamples: true });

// The command, over files held in memory; --format json gives a document to parse.
await runInMemory(compiler, ['--double', '--freqresp', '96:20:20000', '--format', 'json', 'prog.dsp'],
                  { 'prog.dsp': code });
```

The command compiles `prog.dsp` under another root group than `measure()`
does, so the page passes it the control paths without their root (`cutoff`
instead of `/dsp/cutoff`): faustprobe accepts a trailing fragment of a path.

All of `app.js` is plain JavaScript: read it for the plots (canvas) and the
rest.

## Versions

Tested with @grame/faustprobe 0.2.1, @grame/faustwasm 0.25.1 (libfaust 2.95.5)
in Chromium. Each action takes 10 to 70 ms; libfaust loads in under 100 ms
from a local server.

## Publishing

`.github/workflows/pages.yml` publishes the site on GitHub Pages at each push
to `main`: it runs `npm ci`, then copies the page and only the package files it
loads (`faustwasm/dist/esm`, `faustwasm/libfaust-wasm`, `faustprobe/dist`,
about 8.5 MB) into the site, with the same paths, so the import map works
unchanged.

## License

MIT (see `LICENSE`). The Faust logo in `img/` belongs to GRAME-CNCM.
