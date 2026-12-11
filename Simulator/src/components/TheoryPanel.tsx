import React from 'react';

interface TheoryTopic {
  num: string;
  question: string;
  equation?: string;
  explanation: string;
}

const TOPICS: TheoryTopic[] = [
  {
    num: '01',
    question: 'Conventional AM (DSB-FC) & Envelope Detection',
    equation: 's(t) = Ac[1 + μ cos(2πfmt)]cos(2πfct)  ·  1/fc ≪ RC ≪ 1/fm',
    explanation:
      'Adds a carrier offset so E(t) = Ac + m(t) remains strictly positive when μ ≤ 1. Bandwidth is 2fm and efficiency caps at 33.3% (μ = 1). If μ > 1, E(t) crosses zero and reverses carrier phase, causing diode-RC folding distortion.',
  },
  {
    num: '02',
    question: 'DSB-SC & Imperfect Coherent Synchronization',
    equation: 's(t) = m(t)·Ac cos(2πfct)  →  v_rec(t) = A_ideal · m(t) cos(2πΔft + φ)',
    explanation:
      'Suppresses the carrier (Pc = 0 W) for 100% sideband efficiency across BW = 2fm. In coherent detection, any static phase error φ attenuates amplitude by cos(φ) (quadrature null at 90°, inversion at 180°), while frequency offset Δf produces slow amplitude beating.',
  },
  {
    num: '03',
    question: 'SSB-SC Generation: Phase-Shift vs. Filtering Method',
    equation: 'Phasing: (Ac/2)[m cos ωct ∓ m̂ sin ωct]  |  Filtering: BPF_USB/LSB{ m(t)·c(t) }',
    explanation:
      'Both methods halve bandwidth to BW = fm. The Phase-Shift method uses a wideband 90° Hilbert transformer m̂(t) to cancel the unwanted sideband mathematically. The Filtering method forms DSB-SC first and rejects the opposite sideband via a sharp bandpass filter—avoiding wideband phase shifters, though steep transition bands are needed when fm is small.',
  },
  {
    num: '04',
    question: 'Pilot Tone & Squaring Loop Carrier Recovery',
    equation: 'Squaring: r²(t) → BPF(2fc) → ÷2 PLL  |  Pilot: BPF(fc){ r(t) } → PLL',
    explanation:
      'Pilot recovery transmits a low-amplitude reference tone at fc (incurring small pilot power overhead) so a narrowband PLL tracks phase unambiguously. Squaring loops recover 2fc from DSB-SC without a pilot, but dividing 2fc by 2 creates a symmetric 0° / 180° phase ambiguity that can invert recovered polarity (−m(t)).',
  },
  {
    num: '05',
    question: 'Costas Loop Closed-Loop Carrier Synchronization',
    equation: 'I = LPF{2r cos θ} · Q = LPF{−2r sin θ} · e_pd = I·Q ∝ −½ sin(2Δθ)',
    explanation:
      'A Costas loop runs quadrature I and Q product arms through arm LPFs and multiplies I·Q to drive a PI loop filter and NCO. It tracks carrier frequency/phase offsets on symmetric DSB-SC signals without a pilot, exhibits the same 180° ambiguity, and cannot lock onto asymmetric SSB-SC.',
  },
  {
    num: '06',
    question: 'Superheterodyne Receiver Frequency Conversion',
    equation: 'f_IF = |f_LO − f_RF|  ·  f_LO = f_tune + f_IF  ·  f_image = f_LO + f_IF',
    explanation:
      'An RF preselector isolates the tuned station, and a mixer translates the RF carrier to a fixed Intermediate Frequency (f_IF) where narrow high-Q IF filtering, AGC gain, and envelope or coherent demodulation take place identically regardless of station carrier frequency.',
  },
];

export const TheoryPanel: React.FC = () => {
  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          AM Modulation, Carrier Recovery & Superheterodyne Theory
        </h2>
        <span className="text-xs text-slate-500">
          Mathematical foundations for DSB-FC, DSB-SC, SSB-SC (Phasing & Filtering), Carrier Recovery & Superhet Reception
        </span>
      </div>

      <div className="divide-y divide-slate-200">
        {TOPICS.map((item) => (
          <div
            key={item.num}
            className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-start"
          >
            <div className="md:col-span-4 space-y-1">
              <div className="text-xs font-mono text-slate-400">{item.num}.</div>
              <h3 className="text-sm font-semibold text-slate-900">
                {item.question}
              </h3>
            </div>
            <div className="md:col-span-8 space-y-1.5">
              {item.equation && (
                <div className="inline-block px-2.5 py-1 bg-slate-50 border border-slate-200 rounded text-xs font-mono text-slate-800">
                  {item.equation}
                </div>
              )}
              <p className="text-xs text-slate-600 leading-relaxed">
                {item.explanation}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
