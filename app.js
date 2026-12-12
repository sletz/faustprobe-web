// faustprobe in a web page: the whole probe runs here, on libfaust compiled to WebAssembly.
import { instantiateFaustModuleFromFile, LibFaust, FaustCompiler } from '@grame/faustwasm/dist/esm/index.js';
import { ProbeCompiler, Probe, measure, runInMemory, VERSION } from '@grame/faustprobe';

const EXAMPLES = {
    'Sine oscillator': `import("stdfaust.lib");
freq = hslider("freq [unit:Hz]", 440, 20, 4000, 1);
gain = hslider("gain", 0.5, 0, 1, 0.01);
process = os.osc(freq) * gain;`,
    'Resonant lowpass (feed it noise)': `import("stdfaust.lib");
fc = hslider("cutoff [unit:Hz]", 1000, 50, 10000, 1);
q = hslider("q", 2, 0.5, 10, 0.1);
process = fi.resonlp(fc, q, 1);`,
    'Stereo freeverb': `import("stdfaust.lib");
room = hslider("room", 0.7, 0, 1, 0.01);
damp = hslider("damp", 0.5, 0, 1, 0.01);
process = _ <: re.stereo_freeverb(room, 0.5, damp, 23);`,
    'Plucked note (gate)': `import("stdfaust.lib");
freq = hslider("freq [unit:Hz]", 220, 50, 1000, 1);
gate = button("gate");
process = os.sawtooth(freq) * en.ar(0.005, 0.6, gate) : fi.lowpass(2, 3000) * 0.5;`,
    'Soft clipper': `import("stdfaust.lib");
drive = hslider("drive", 0.5, 0, 1, 0.01);
process = ef.cubicnl(drive, 0);`,
    'Unstable feedback (blows up)': `import("stdfaust.lib");
fb = hslider("feedback", 1.01, 0, 1.2, 0.01);
process = + ~ *(fb);`,
    'Compile error': `import("stdfaust.lib");
process = os.osc(440) : fi.lowpass(2);   // fi.lowpass(N, fc) has two parameters`,
};

const $ = (id) => document.getElementById(id);
let compiler = null;
let controls = [];          // writable controls of the last compile
let lastSamples = null;     // rendered window, for Listen
let lastSr = 48000;
let compiledCode = null;  // source of the controls shown

// ---------------------------------------------------------------- start up

for (const name of Object.keys(EXAMPLES)) $('example').add(new Option(name, name));
$('example').onchange = () => { $('code').value = EXAMPLES[$('example').value]; compileProgram(); };
$('code').value = EXAMPLES['Sine oscillator'];

const t0 = performance.now();
try {
    const module = await instantiateFaustModuleFromFile('./node_modules/@grame/faustwasm/libfaust-wasm/libfaust-wasm.js');
    const faust = new FaustCompiler(new LibFaust(module));
    compiler = new ProbeCompiler(faust);
    $('engine').textContent = `faustprobe ${VERSION}, libfaust ${faust.version()}, loaded in ${Math.round(performance.now() - t0)} ms.`;
    $('compile').disabled = false;
    await compileProgram();
} catch (e) {
    $('engine').textContent = `libfaust did not load: ${e}`;
}

$('compile').onclick = compileProgram;
for (const b of document.querySelectorAll('#tabs button')) {
    b.onclick = () => {
        document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
        document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== `tab-${b.dataset.tab}`));
    };
}
const RUNS = { measure: runMeasure, freqresp: runFreqresp, sweep: runSweep, check: runCheck, diagram: runDiagram, cli: runCommandLine };
for (const b of document.querySelectorAll('button.run')) b.onclick = () => busy(RUNS[b.dataset.run]);
$('listen').onclick = listen;
window.faustprobeDemo = { RUNS, get compiler() { return compiler; } };   // for tests from the console

// ---------------------------------------------------------------- helpers

function settings() {
    return { sr: Number($('sr').value), frames: Number($('frames').value), input: $('input').value };
}
function values() {
    const v = {};
    for (const c of controls) v[c.path] = Number($(`ctl-${c.index}`).value);
    return v;
}
/** A path without its root group (`/dsp/freq` gives `freq`): the command compiles `prog.dsp`
 *  under another root, and accepts a trailing fragment of the path. */
const rel = (path) => path.replace(/^\/[^/]+\//, '');
/** The render options of the command line, from the form. */
function renderArgs({ withInput = true, except = null } = {}) {
    const { sr, frames, input } = settings();
    const args = ['--double', '--sr', String(sr), '-n', String(frames)];
    if (withInput) args.push('--in', input);
    for (const [path, value] of Object.entries(values())) if (path !== except) args.push('--set', `${rel(path)}=${value}`);
    return args;
}
async function cli(args) {
    return runInMemory(compiler, [...args, 'prog.dsp'], { 'prog.dsp': $('code').value });
}
async function busy(fn) {
    if (!compiler) return;
    const buttons = document.querySelectorAll('button.run, #compile');
    buttons.forEach((b) => (b.disabled = true));
    $('status').textContent = 'running…';
    const t = performance.now();
    try {
        // The code was edited since the last compile: refresh the controls first.
        if ($('code').value !== compiledCode && !(await compileProgram())) return;
        await fn();
        $('status').textContent = `done in ${Math.round(performance.now() - t)} ms`;
    } catch (e) {
        $('status').innerHTML = `<span class="verdict bad">${escape(String(e.message ?? e))}</span>`;
    } finally {
        buttons.forEach((b) => (b.disabled = false));
    }
}
function escape(s) {
    return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
function fmt(x, digits = 4) {
    if (x === null || x === undefined) return '–';
    if (!Number.isFinite(x)) return String(x);
    return Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(3) : x.toFixed(digits).replace(/\.?0+$/, '');
}
const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
function verdict(status, okText, badText) {
    return `<p class="verdict ${status === 0 ? 'ok' : 'bad'}">${status === 0 ? okText : badText} (exit status ${status})</p>`;
}
function cliOutput(run) {
    let html = '';
    if (run.stdout) html += `<pre>${escape(run.stdout)}</pre>`;
    if (run.stderr) html += `<pre class="muted">${escape(run.stderr)}</pre>`;
    return html;
}

// ---------------------------------------------------------------- compile

async function compileProgram() {
    if (!compiler) return false;
    compiledCode = $('code').value;
    try {
        const factory = await compiler.compile('dsp', $('code').value, { double: true });
        const probe = Probe.instantiate(factory, settings().sr);
        controls = probe.controls.list().filter((c) => c.kind !== 'bargraph');
        $('io').textContent = `· ${probe.inputs} in, ${probe.outputs} out`;
        $('controls').classList.remove('muted');
        $('controls').innerHTML = controls.length
            ? controls.map(controlRow).join('')
            : '<span class="muted">No controls.</span>';
        for (const c of controls) {
            const input = $(`ctl-${c.index}`);
            input.oninput = () => ($(`val-${c.index}`).textContent = fmt(Number(input.value)));
        }
        $('sw-control').innerHTML = controls
            .filter((c) => c.kind !== 'button' && c.kind !== 'checkbox')
            .map((c) => `<option value="${c.index}">${escape(c.path)}</option>`)
            .join('');
        $('status').innerHTML = '<span class="verdict ok">compiled</span>';
        return true;
    } catch (e) {
        controls = [];
        $('io').textContent = '';
        $('controls').innerHTML = '<span class="muted">The program does not compile.</span>';
        $('status').innerHTML = `<span class="verdict bad">${escape(String(e.message ?? e))}</span>`;
        return false;
    }
}
function controlRow(c) {
    const toggle = c.kind === 'button' || c.kind === 'checkbox';
    // A button is held down for the whole render when set to 1 (a note that stays on).
    const init = toggle ? 1 : c.init;
    const min = toggle ? 0 : c.min, max = toggle ? 1 : c.max, step = toggle ? 1 : c.step || (c.max - c.min) / 100;
    const label = c.path.split('/').pop();
    return `<div class="control"><code title="${escape(c.path)}">${escape(label)}${toggle ? ` (${c.kind})` : ''}</code>
        <input type="range" id="ctl-${c.index}" min="${min}" max="${max}" step="${step}" value="${init}">
        <span id="val-${c.index}">${fmt(init)}</span></div>`;
}

// ---------------------------------------------------------------- measure

async function runMeasure() {
    const { sr, frames, input } = settings();
    const r = await measure(compiler, {
        code: $('code').value, sampleRate: sr, frames, input, set: values(),
        describe: $('describe').value.trim() || undefined, keepSamples: true,
    });
    lastSamples = r.samples;
    lastSr = sr;
    $('listen').disabled = !r.samples?.length;
    drawWave($('wave'), r.samples, sr);
    const rows = r.stats.channels.map((c, i) => `<tr><td>out ${i}</td><td>${fmt(c.peak)}</td><td>${fmt(db(c.peak), 1)}</td>
        <td>${fmt(c.rms)}</td><td>${fmt(db(c.rms), 1)}</td><td>${fmt(c.dc)}</td>
        <td class="verdict ${c.finite ? 'ok' : 'bad'}">${c.finite ? 'yes' : `no, from frame ${c.firstNonFinite?.frame ?? '?'}`}</td></tr>`);
    const described = Object.entries(r.describe).map(([k, v]) => `<tr><td>${escape(k)}</td><td>${fmt(v, 3)}</td></tr>`);
    const bars = Object.entries(r.bargraphs).map(([k, v]) => `<tr><td>${escape(k)}</td><td>${fmt(v)}</td></tr>`);
    $('measure-out').innerHTML = `
        <table><tr><th>channel</th><th>peak</th><th>dBFS</th><th>rms</th><th>dBFS</th><th>dc</th><th>finite</th></tr>${rows.join('')}</table>
        ${described.length ? `<table><tr><th>descriptor</th><th>value</th></tr>${described.join('')}</table>` : ''}
        ${bars.length ? `<table><tr><th>bargraph</th><th>value</th></tr>${bars.join('')}</table>` : ''}
        <p class="muted">${r.inputs} inputs, ${r.outputs} outputs, ${frames} frames at ${sr} Hz, input ${escape(input)}.</p>`;
}

function listen() {
    if (!lastSamples?.length) return;
    const ctx = new AudioContext({ sampleRate: lastSr });
    const n = lastSamples[0].length;
    const buffer = ctx.createBuffer(Math.min(lastSamples.length, 2), n, lastSr);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const data = buffer.getChannelData(ch);
        // Hard limit at -1..1 so that an unstable program cannot hurt the ears.
        for (let i = 0; i < n; i++) data[i] = Math.max(-1, Math.min(1, lastSamples[ch][i] || 0));
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.onended = () => ctx.close();
    src.start();
}

// ---------------------------------------------------------------- frequency response

async function runFreqresp() {
    const spec = `${$('fr-points').value}:${$('fr-min').value}:${$('fr-max').value}`;
    const run = await cli([...renderArgs({ withInput: false }), '--freqresp', spec, '--format', 'json']);
    if (run.status !== 0) {
        clear($('fr-plot'));
        $('freqresp-out').innerHTML = verdict(run.status, '', 'No frequency response') + cliOutput(run);
        return;
    }
    const doc = JSON.parse(run.stdout).freqresp;
    const outputs = doc.runs[0].outputs;
    drawResponse($('fr-plot'), doc.hz, outputs.map((o) => o.mag_db));
    const lin = doc.runs[0].linearity;
    $('freqresp-out').innerHTML = `${verdict(0, 'Linear and time-invariant', '')}
        <table><tr><th>check</th><th>relative error</th></tr>
        <tr><td>homogeneity</td><td>${fmt(lin.homogeneity)}</td></tr>
        <tr><td>superposition</td><td>${fmt(lin.superposition)}</td></tr>
        <tr><td>time invariance</td><td>${fmt(lin.time_invariance)}</td></tr>
        <tr><td>time invariance, long shifts</td><td>${fmt(lin.time_invariance_long)}</td></tr></table>
        <p class="muted">${doc.hz.length} frequencies from the impulse response of ${JSON.parse(run.stdout).frames} frames;
        tolerance ${fmt(lin.tolerance)}. faustprobe refuses a program that is not linear and time-invariant, and says why.</p>`;
}

// ---------------------------------------------------------------- sweep

async function runSweep() {
    const c = controls.find((x) => String(x.index) === $('sw-control').value);
    if (!c) throw new Error('No control to sweep: the program needs a slider.');
    const steps = Math.max(2, Number($('sw-steps').value));
    const vals = Array.from({ length: steps }, (_, i) => +(c.min + ((c.max - c.min) * i) / (steps - 1)).toPrecision(6));
    const reduce = $('sw-reduce').value;
    const args = renderArgs({ except: c.path });   // the swept control is not also --set
    const run = await cli([...args, '--sweep', `${rel(c.path)}=${vals.join(',')}`, '--reduce', reduce, '--format', 'json']);
    if (run.status !== 0) {
        clear($('sw-plot'));
        $('sweep-out').innerHTML = verdict(run.status, '', 'The sweep failed') + cliOutput(run);
        return;
    }
    const runs = JSON.parse(run.stdout).runs;
    const ys = runs.map((r) => r[reduce][0]);
    drawXY($('sw-plot'), vals, ys, c.path.split('/').pop(), reduce);
    $('sweep-out').innerHTML = `<table><tr><th>${escape(c.path)}</th><th>${reduce} (out 0)</th></tr>
        ${runs.map((r, i) => `<tr><td>${fmt(vals[i])}</td><td>${fmt(r[reduce][0])}</td></tr>`).join('')}</table>`;
}

// ---------------------------------------------------------------- checks, diagram, command line

async function runCheck() {
    const run = await cli([...renderArgs(), '--quiet', '--check', 'all']);
    $('check-out').innerHTML = verdict(run.status, 'All checks pass', 'A check fails') + cliOutput(run);
}

let diagrams = {};
async function runDiagram() {
    const run = await cli(['--svg', 'svg']);
    diagrams = {};
    for (const [path, bytes] of Object.entries(run.written)) diagrams[path.replace(/^svg\//, '')] = new TextDecoder().decode(bytes);
    if (run.status !== 0 || !diagrams['process.svg']) {
        $('diagram-out').innerHTML = verdict(run.status, '', 'No diagram') + cliOutput(run);
        return;
    }
    showDiagram('process.svg');
}
function showDiagram(file) {
    const out = $('diagram-out');
    const others = Object.keys(diagrams).length - 1;
    out.innerHTML = `<p class="muted">${escape(file)}${others ? ` · ${others} more diagrams: click a block to open it` : ''}
        ${file !== 'process.svg' ? ' · <a href="#" id="diag-top">back to process</a>' : ''}</p>${diagrams[file]}`;
    $('diag-top')?.addEventListener('click', (e) => { e.preventDefault(); showDiagram('process.svg'); });
    // The sub-diagrams are links to other SVG files: open them from memory.
    for (const a of out.querySelectorAll('svg a')) {
        a.addEventListener('click', (e) => {
            const href = (a.getAttribute('href') || a.getAttribute('xlink:href') || '').split('/').pop();
            if (diagrams[href]) { e.preventDefault(); showDiagram(href); }
        });
    }
}

async function runCommandLine() {
    const args = $('cli-args').value.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((a) => a.replace(/^["']|["']$/g, '')) ?? [];
    const run = await cli(args);
    $('cli-out').innerHTML = verdict(run.status, 'OK', 'Failed') + cliOutput(run);
}

// ---------------------------------------------------------------- plots

const COLORS = ['#ff7a2f', '#4dabf7', '#69db7c', '#da77f2'];
const GRID = '#2a3140', FRAME = '#3a4252', TEXT = '#8b94a7';
function clear(canvas) {
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    return g;
}
function axes(g, w, h, pad) {
    g.strokeStyle = FRAME;
    g.lineWidth = 1;
    g.strokeRect(pad.l, pad.t, w - pad.l - pad.r, h - pad.t - pad.b);
    g.fillStyle = TEXT;
    g.font = '11px -apple-system, sans-serif';
}

function drawWave(canvas, samples, sr) {
    const g = clear(canvas), w = canvas.width, h = canvas.height, pad = { l: 40, r: 10, t: 10, b: 20 };
    axes(g, w, h, pad);
    if (!samples?.length || !samples[0].length) return;
    const n = samples[0].length, pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
    let peak = 0;
    for (const ch of samples) for (const x of ch) if (Number.isFinite(x)) peak = Math.max(peak, Math.abs(x));
    const scale = peak > 1 ? peak : 1;
    g.strokeStyle = GRID;
    g.beginPath(); g.moveTo(pad.l, pad.t + ph / 2); g.lineTo(w - pad.r, pad.t + ph / 2); g.stroke();
    g.fillText(`±${fmt(scale, 2)}`, 4, pad.t + 10);
    g.fillText(`${fmt(n / sr, 3)} s`, w - pad.r - 40, h - 5);
    samples.forEach((ch, c) => {
        g.strokeStyle = COLORS[c % COLORS.length];
        g.globalAlpha = samples.length > 1 ? 0.75 : 1;
        g.beginPath();
        for (let px = 0; px < pw; px++) {            // min and max of the frames under each pixel
            const a = Math.floor((px * n) / pw), b = Math.max(a + 1, Math.floor(((px + 1) * n) / pw));
            let lo = Infinity, hi = -Infinity;
            for (let i = a; i < b; i++) { const x = ch[i]; if (Number.isFinite(x)) { lo = Math.min(lo, x); hi = Math.max(hi, x); } }
            if (lo === Infinity) continue;
            const y = (v) => pad.t + ph / 2 - (v / scale) * (ph / 2);
            g.moveTo(pad.l + px, y(hi));
            g.lineTo(pad.l + px, y(lo) + 0.5);
        }
        g.stroke();
    });
    g.globalAlpha = 1;
}

function drawResponse(canvas, hz, curves) {
    const g = clear(canvas), w = canvas.width, h = canvas.height, pad = { l: 44, r: 10, t: 10, b: 24 };
    axes(g, w, h, pad);
    const finite = curves.flat().filter(Number.isFinite);
    const top = Math.ceil(Math.max(...finite, 0) / 6) * 6 + 6, bottom = Math.max(Math.floor(Math.min(...finite) / 12) * 12, top - 96);
    const lx = (f) => pad.l + ((Math.log10(f) - Math.log10(hz[0])) / (Math.log10(hz.at(-1)) - Math.log10(hz[0]))) * (w - pad.l - pad.r);
    const ly = (d) => pad.t + ((top - Math.max(d, bottom)) / (top - bottom)) * (h - pad.t - pad.b);
    g.strokeStyle = GRID;
    for (let d = bottom; d <= top; d += 12) { g.beginPath(); g.moveTo(pad.l, ly(d)); g.lineTo(w - pad.r, ly(d)); g.stroke(); g.fillText(`${d} dB`, 2, ly(d) + 4); }
    for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
        if (f < hz[0] || f > hz.at(-1)) continue;
        g.beginPath(); g.moveTo(lx(f), pad.t); g.lineTo(lx(f), h - pad.b); g.stroke();
        g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), lx(f) - 8, h - 8);
    }
    curves.forEach((mag, c) => {
        const path = new Path2D();
        mag.forEach((d, i) => (i ? path.lineTo(lx(hz[i]), ly(d)) : path.moveTo(lx(hz[i]), ly(d))));
        if (curves.length === 1) {          // a soft fill under a single curve
            const area = new Path2D(path);
            area.lineTo(lx(hz.at(-1)), h - pad.b);
            area.lineTo(lx(hz[0]), h - pad.b);
            const grad = g.createLinearGradient(0, pad.t, 0, h - pad.b);
            grad.addColorStop(0, 'rgba(255,122,47,0.28)');
            grad.addColorStop(1, 'rgba(255,122,47,0)');
            g.fillStyle = grad;
            g.fill(area);
        }
        g.strokeStyle = COLORS[c % COLORS.length];
        g.lineWidth = 2;
        g.stroke(path);
    });
    g.lineWidth = 1;
}

function drawXY(canvas, xs, ys, xLabel, yLabel) {
    const g = clear(canvas), w = canvas.width, h = canvas.height, pad = { l: 60, r: 10, t: 10, b: 24 };
    axes(g, w, h, pad);
    const fy = ys.filter(Number.isFinite);
    const lo = Math.min(...fy, 0), hi = Math.max(...fy) || 1;
    const px = (x) => pad.l + ((x - xs[0]) / (xs.at(-1) - xs[0] || 1)) * (w - pad.l - pad.r);
    const py = (y) => pad.t + ((hi - y) / (hi - lo || 1)) * (h - pad.t - pad.b);
    g.fillText(`${yLabel} ${fmt(hi, 3)}`, 2, pad.t + 10);
    g.fillText(fmt(lo, 3), 2, h - pad.b);
    g.fillText(`${xLabel}: ${fmt(xs[0])} … ${fmt(xs.at(-1))}`, pad.l + 4, h - 6);
    g.strokeStyle = COLORS[0];
    g.fillStyle = COLORS[0];
    g.lineWidth = 2;
    g.beginPath();
    xs.forEach((x, i) => (Number.isFinite(ys[i]) ? (i ? g.lineTo(px(x), py(ys[i])) : g.moveTo(px(x), py(ys[i]))) : null));
    g.stroke();
    xs.forEach((x, i) => { if (Number.isFinite(ys[i])) { g.beginPath(); g.arc(px(x), py(ys[i]), 3, 0, 7); g.fill(); } });
    g.lineWidth = 1;
}
