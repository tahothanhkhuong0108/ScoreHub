// Genuine Bodymovin / LottieFiles v5.12.2 JSON animations tailored to ScoreHub's emerald palette.
// Rendered natively via lottie-react (lottie-web) with zero external CDN failures.

const EASE_IO = { i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } };
const EASE_2D = { i: { x: [0.42, 0.42], y: [1, 1] }, o: { x: [0.58, 0.58], y: [0, 0] } };
const EASE_3D = { i: { x: [0.42, 0.42, 0.42], y: [1, 1, 1] }, o: { x: [0.58, 0.58, 0.58], y: [0, 0, 0] } };

// 1. Ứng dụng trí tuệ nhân tạo — Orbiting AI neural rings + pulsing 4-point AI star
export const aiBrainLottie = {
  v: "5.12.2",
  fr: 60,
  ip: 0,
  op: 180,
  w: 120,
  h: 120,
  nm: "ScoreHub AI Core",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "Center Sparkle",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: {
          a: 1,
          k: [
            { t: 0, s: [0], ...EASE_IO },
            { t: 90, s: [180], ...EASE_IO },
            { t: 180, s: [360] },
          ],
        },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [92, 92, 100], ...EASE_3D },
            { t: 45, s: [112, 112, 100], ...EASE_3D },
            { t: 90, s: [92, 92, 100], ...EASE_3D },
            { t: 135, s: [112, 112, 100], ...EASE_3D },
            { t: 180, s: [92, 92, 100] },
          ],
        },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            {
              ty: "sr",
              sy: 1,
              d: 1,
              pt: { a: 0, k: 4 },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 0 },
              ir: { a: 0, k: 7 },
              is: { a: 0, k: 0 },
              or: { a: 0, k: 22 },
              os: { a: 0, k: 0 },
              nm: "AI Star",
            },
            { ty: "fl", c: { a: 0, k: [0.086, 0.549, 0.322, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Star Group",
        },
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: "Orbit Ring 1",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: {
          a: 1,
          k: [
            { t: 0, s: [0], i: { x: [1], y: [1] }, o: { x: [0], y: [0] } },
            { t: 180, s: [360] },
          ],
        },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "el", d: 1, s: { a: 0, k: [76, 76] }, p: { a: 0, k: [0, 0] }, nm: "Ring" },
            {
              ty: "st",
              c: { a: 0, k: [0.145, 0.827, 0.4, 1] },
              o: { a: 0, k: 45 },
              w: { a: 0, k: 2 },
              lc: 2,
              lj: 2,
              d: [
                { n: "d", nm: "dash", v: { a: 0, k: 8 } },
                { n: "g", nm: "gap", v: { a: 0, k: 6 } },
              ],
              nm: "Stroke",
            },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Dashed Ring",
        },
        {
          ty: "gr",
          it: [
            { ty: "el", d: 1, s: { a: 0, k: [11, 11] }, p: { a: 0, k: [38, 0] }, nm: "Node A" },
            { ty: "fl", c: { a: 0, k: [0.145, 0.827, 0.4, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill A" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Orbiter A",
        },
        {
          ty: "gr",
          it: [
            { ty: "el", d: 1, s: { a: 0, k: [8, 8] }, p: { a: 0, k: [-38, 0] }, nm: "Node B" },
            { ty: "fl", c: { a: 0, k: [0.078, 0.176, 0.141, 1] }, o: { a: 0, k: 85 }, r: 1, nm: "Fill B" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Orbiter B",
        },
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
    {
      ddd: 0,
      ind: 3,
      ty: 4,
      nm: "Pulse Halo",
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [40], ...EASE_IO },
            { t: 90, s: [8], ...EASE_IO },
            { t: 180, s: [40] },
          ],
        },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [85, 85, 100], ...EASE_3D },
            { t: 90, s: [115, 115, 100], ...EASE_3D },
            { t: 180, s: [85, 85, 100] },
          ],
        },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "el", d: 1, s: { a: 0, k: [92, 92] }, p: { a: 0, k: [0, 0] }, nm: "Halo" },
            { ty: "fl", c: { a: 0, k: [0.145, 0.827, 0.4, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Halo Group",
        },
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
  ],
};

// 2. Nhận diện điểm số — Document sheet with animated green OCR laser sweep & verified pulse
export const scoreScanLottie = {
  v: "5.12.2",
  fr: 60,
  ip: 0,
  op: 150,
  w: 120,
  h: 120,
  nm: "ScoreHub OCR Scanner",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "Scan Beam",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: {
          a: 1,
          k: [
            { t: 0, s: [60, 28, 0], ...EASE_2D },
            { t: 75, s: [60, 92, 0], ...EASE_2D },
            { t: 150, s: [60, 28, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "rc", d: 1, s: { a: 0, k: [82, 4] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 2 }, nm: "Laser" },
            { ty: "fl", c: { a: 0, k: [0.145, 0.827, 0.4, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Laser Group",
        },
        {
          ty: "gr",
          it: [
            { ty: "rc", d: 1, s: { a: 0, k: [76, 14] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 4 }, nm: "Glow" },
            { ty: "fl", c: { a: 0, k: [0.145, 0.827, 0.4, 1] }, o: { a: 0, k: 22 }, r: 1, nm: "Fill Glow" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Glow Group",
        },
      ],
      ip: 0,
      op: 150,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: "Verified Badge",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [88, 86, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [92, 92, 100], ...EASE_3D },
            { t: 65, s: [92, 92, 100], ...EASE_3D },
            { t: 85, s: [118, 118, 100], ...EASE_3D },
            { t: 110, s: [98, 98, 100], ...EASE_3D },
            { t: 150, s: [92, 92, 100] },
          ],
        },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "el", d: 1, s: { a: 0, k: [26, 26] }, p: { a: 0, k: [0, 0] }, nm: "Circle" },
            { ty: "fl", c: { a: 0, k: [0.086, 0.549, 0.322, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Badge Bg",
        },
        {
          ty: "gr",
          it: [
            {
              ty: "sh",
              d: 1,
              ks: {
                a: 0,
                k: {
                  i: [[0, 0], [0, 0], [0, 0]],
                  o: [[0, 0], [0, 0], [0, 0]],
                  v: [[-5, 0], [-1.5, 4], [5.5, -4]],
                  c: false,
                },
              },
              nm: "Tick",
            },
            { ty: "st", c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 2.6 }, lc: 2, lj: 2, nm: "Tick Stroke" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Checkmark",
        },
      ],
      ip: 0,
      op: 150,
      st: 0,
    },
    {
      ddd: 0,
      ind: 3,
      ty: 4,
      nm: "Sheet Card",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "rc", d: 1, s: { a: 0, k: [66, 80] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 10 }, nm: "Paper" },
            { ty: "fl", c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Paper Fill" },
            { ty: "st", c: { a: 0, k: [0.086, 0.549, 0.322, 1] }, o: { a: 0, k: 30 }, w: { a: 0, k: 2 }, lc: 2, lj: 2, nm: "Paper Border" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Paper Group",
        },
        ...[
          [-20, 42],
          [-6, 36],
          [8, 44],
          [22, 30],
        ].map(([y, w], idx) => ({
          ty: "gr",
          it: [
            { ty: "rc", d: 1, s: { a: 0, k: [w, 6] }, p: { a: 0, k: [-22 + w / 2, y] }, r: { a: 0, k: 3 }, nm: `Row ${idx}` },
            { ty: "fl", c: { a: 0, k: idx === 1 ? [0.145, 0.827, 0.4, 1] : [0.78, 0.86, 0.81, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Row Fill" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: `Row Group ${idx}`,
        })),
      ],
      ip: 0,
      op: 150,
      st: 0,
    },
  ],
};

// 3. Biểu đồ thông minh — Animated staggered bar chart + floating trend spark
export const smartChartLottie = {
  v: "5.12.2",
  fr: 60,
  ip: 0,
  op: 160,
  w: 120,
  h: 120,
  nm: "ScoreHub Smart Chart",
  ddd: 0,
  assets: [],
  layers: [
    ...[
      { x: 30, color: [0.863, 0.251, 0.349, 1], h1: 48, h2: 72, t1: 0, t2: 50 },
      { x: 50, color: [0.85, 0.58, 0.12, 1], h1: 68, h2: 100, t1: 15, t2: 65 },
      { x: 70, color: [0.086, 0.549, 0.322, 1], h1: 80, h2: 118, t1: 30, t2: 80 },
      { x: 90, color: [0.145, 0.827, 0.4, 1], h1: 58, h2: 96, t1: 45, t2: 95 },
    ].map((bar, idx) => ({
      ddd: 0,
      ind: idx + 1,
      ty: 4,
      nm: `Bar ${idx + 1}`,
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [bar.x, 96, 0] },
        a: { a: 0, k: [0, 30, 0] },
        s: {
          a: 1,
          k: [
            { t: bar.t1, s: [100, bar.h1, 100], ...EASE_3D },
            { t: bar.t2, s: [100, bar.h2, 100], ...EASE_3D },
            { t: Math.min(155, bar.t2 + 55), s: [100, bar.h1, 100] },
          ],
        },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "rc", d: 1, s: { a: 0, k: [13, 60] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 5 }, nm: "Bar Rect" },
            { ty: "fl", c: { a: 0, k: bar.color }, o: { a: 0, k: 100 }, r: 1, nm: "Bar Fill" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: `Bar Group ${idx + 1}`,
        },
      ],
      ip: 0,
      op: 160,
      st: 0,
    })),
    {
      ddd: 0,
      ind: 5,
      ty: 4,
      nm: "Baseline",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 99, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            { ty: "rc", d: 1, s: { a: 0, k: [88, 3] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 1.5 }, nm: "Axis" },
            { ty: "fl", c: { a: 0, k: [0.078, 0.176, 0.141, 1] }, o: { a: 0, k: 22 }, r: 1, nm: "Axis Fill" },
            { ty: "tr", p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
          nm: "Axis Group",
        },
      ],
      ip: 0,
      op: 160,
      st: 0,
    },
  ],
};
