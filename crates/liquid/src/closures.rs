//! What a porous material does with a liquid, as two curves of its saturation S:
//! the suction it holds it with and the share of its permeability that is left.
//! The twin of `web/src/porous-closures.js`, operation for operation.

use crate::math::{exponential, least, logarithm, most, power};
use this_3d_json::Value;
use this_3d_lattice::read::{number, object, text};

pub(crate) const KNOTS: usize = 1024;
/// Gauss's four points in 0…1, and what each weighs.
const GAUSS: [[f64; 2]; 4] = [
    [0.06943184420297371, 0.17392742256872692],
    [0.33000947820757187, 0.3260725774312731],
    [0.6699905217924281, 0.3260725774312731],
    [0.9305681557970262, 0.17392742256872692],
];

/// `(1 − d)^(−p) − 1`, without losing what is left of it when d is nearly nothing.
fn beyond(d: f64, p: f64) -> f64 {
    if d > 1e-3 {
        power(1. - d, -p) - 1.
    } else {
        p * d
            * (1.
                + (p + 1.) / 2.
                    * d
                    * (1.
                        + (p + 2.) / 3.
                            * d
                            * (1.
                                + (p + 3.) / 4.
                                    * d
                                    * (1. + (p + 4.) / 5. * d * (1. + (p + 5.) / 6. * d)))))
    }
}

/// A family of curves, with authored parameters; suctions in Pa.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Closure {
    /// `power` of the saturation: 3 + 2/λ if it is not told otherwise.
    BrooksCorey {
        entry: f64,
        lambda: f64,
        power: f64,
    },
    VanGenuchten {
        suction: f64,
        n: f64,
        connectivity: f64,
    },
    Gardner {
        suction: f64,
    },
    Haverkamp {
        suction: f64,
        beta: f64,
        conduction: f64,
        gamma: f64,
    },
}
impl Closure {
    /// Brooks and Corey's, with their own power.
    pub fn brooks_corey(entry: f64, lambda: f64) -> Closure {
        Closure::BrooksCorey {
            entry,
            lambda,
            power: 3. + 2. / lambda,
        }
    }
    /// # Errors
    ///
    /// What is wrong with it.
    pub fn read(source: Option<&Value>) -> Result<Closure, String> {
        let Some(source @ Value::Pairs(pairs)) = source else {
            return Err("closure".to_owned());
        };
        let known = |keys: &[&str]| {
            let mut each = pairs.iter();
            if each.all(|(key, _)| key == "kind" || keys.contains(&key.as_str())) {
                Ok(())
            } else {
                Err("closure: unknown field".to_owned())
            }
        };
        let told = |v: Option<&Value>| number(v, f64::MIN, f64::MAX).unwrap_or(f64::NAN);
        let of = |key: &str| told(source.get(key));
        let or = |key: &str, other: f64| match source.get(key) {
            None => other,
            given => told(given),
        };
        let closure = match source.get("kind").and_then(Value::text) {
            Some("brooks-corey") => {
                known(&["entry", "lambda", "power"])?;
                let lambda = of("lambda");
                Closure::BrooksCorey {
                    entry: of("entry"),
                    lambda,
                    power: or("power", 3. + 2. / lambda),
                }
            }
            Some("van-genuchten") => {
                known(&["suction", "n", "connectivity"])?;
                Closure::VanGenuchten {
                    suction: of("suction"),
                    n: of("n"),
                    connectivity: or("connectivity", 0.5),
                }
            }
            Some("gardner") => {
                known(&["suction"])?;
                Closure::Gardner {
                    suction: of("suction"),
                }
            }
            Some("haverkamp") => {
                known(&["suction", "beta", "conduction", "gamma"])?;
                Closure::Haverkamp {
                    suction: of("suction"),
                    beta: of("beta"),
                    conduction: of("conduction"),
                    gamma: of("gamma"),
                }
            }
            _ => {
                return Err("closure: brooks-corey, van-genuchten, gardner or haverkamp".to_owned());
            }
        };
        closure.check()?;
        Ok(closure)
    }
    /// # Errors
    ///
    /// What is out of its bounds.
    pub fn check(&self) -> Result<(), String> {
        let within = |v: f64, low: f64, high: f64| v >= low && v <= high;
        let pascals = |v: f64| within(v, 1e-3, 1e9);
        let (good, what) = match *self {
            Closure::BrooksCorey {
                entry,
                lambda,
                power,
            } => (
                pascals(entry) && within(lambda, 0.05, 50.) && within(power, 1., 60.),
                "closure: entry (Pa), lambda or power",
            ),
            Closure::VanGenuchten {
                suction,
                n,
                connectivity,
            } => (
                pascals(suction) && within(n, 1.05, 20.) && within(connectivity, -2., 5.),
                "closure: suction (Pa), n or connectivity",
            ),
            Closure::Gardner { suction } => (pascals(suction), "closure: suction (Pa)"),
            Closure::Haverkamp {
                suction,
                beta,
                conduction,
                gamma,
            } => (
                pascals(suction)
                    && pascals(conduction)
                    && within(beta, 1.05, 20.)
                    && within(gamma, 1.2, 40.),
                "closure: suction, beta, conduction or gamma",
            ),
        };
        if good { Ok(()) } else { Err(what.to_owned()) }
    }
    /// What it is told by.
    pub fn value(&self) -> Value {
        let of = |kind: &str, numbers: &[(&str, f64)]| {
            let mut pairs = vec![("kind", text(kind))];
            pairs.extend(numbers.iter().map(|&(key, v)| (key, Value::Number(v))));
            object(pairs)
        };
        match *self {
            Closure::BrooksCorey {
                entry,
                lambda,
                power,
            } => of(
                "brooks-corey",
                &[("entry", entry), ("lambda", lambda), ("power", power)],
            ),
            Closure::VanGenuchten {
                suction,
                n,
                connectivity,
            } => of(
                "van-genuchten",
                &[
                    ("suction", suction),
                    ("n", n),
                    ("connectivity", connectivity),
                ],
            ),
            Closure::Gardner { suction } => of("gardner", &[("suction", suction)]),
            Closure::Haverkamp {
                suction,
                beta,
                conduction,
                gamma,
            } => of(
                "haverkamp",
                &[
                    ("suction", suction),
                    ("beta", beta),
                    ("conduction", conduction),
                    ("gamma", gamma),
                ],
            ),
        }
    }
    /// The suction under which it starts to empty.
    pub fn entry(&self) -> f64 {
        match *self {
            Closure::BrooksCorey { entry, .. } => entry,
            _ => 0.,
        }
    }
    /// How `d = (1 − y)^bend` goes where it is nearly full.
    fn bend(&self) -> f64 {
        match *self {
            Closure::VanGenuchten { n, .. } => n,
            Closure::Haverkamp { beta, .. } => beta,
            _ => 1.,
        }
    }
    /// Pa, for a saturation `s` of which `d = 1 − s` is empty.
    pub fn suction(&self, s: f64, d: f64) -> f64 {
        match *self {
            Closure::BrooksCorey { entry, lambda, .. } => entry * power(s, -1. / lambda),
            Closure::VanGenuchten { suction, n, .. } => {
                if d <= 0. {
                    0.
                } else {
                    let m = 1. - 1. / n;
                    suction * power(beyond(d, 1. / m), 1. / n)
                }
            }
            Closure::Gardner { suction } => -suction * logarithm(s),
            Closure::Haverkamp { suction, beta, .. } => {
                if d <= 0. {
                    0.
                } else {
                    suction * power(d / s, 1. / beta)
                }
            }
        }
    }
    /// How fast the suction grows with y; `r = 1 − y`.
    fn rises(&self, s: f64, d: f64, r: f64) -> f64 {
        match *self {
            Closure::BrooksCorey { entry, lambda, .. } => {
                entry / lambda * power(s, -1. / lambda - 1.)
            }
            Closure::VanGenuchten { suction, n, .. } => {
                let m = 1. - 1. / n;
                let a = beyond(d, 1. / m);
                suction / m * power(s, -1. / m - 1.) * (power(a, 1. / n) / a) * power(r, n - 1.)
            }
            Closure::Gardner { suction } => suction / s,
            Closure::Haverkamp { .. } => self.suction(s, d) / (s * r),
        }
    }
    /// The share of the permeability that is left.
    pub fn conducts(&self, s: f64, d: f64) -> f64 {
        match *self {
            Closure::BrooksCorey { power: grade, .. } => power(s, grade),
            Closure::VanGenuchten {
                n, connectivity, ..
            } => {
                if d <= 0. {
                    return 1.;
                }
                if s <= 0. {
                    return 0.;
                }
                let m = 1. - 1. / n;
                let b = power(s, 1. / m);
                let left = if b < 0.5 {
                    -beyond(b, -m)
                } else {
                    1. - power(-beyond(d, -1. / m), m)
                };
                power(s, connectivity) * left * left
            }
            Closure::Gardner { .. } => s,
            Closure::Haverkamp {
                conduction, gamma, ..
            } => 1. / (1. + power(self.suction(s, d) / conduction, gamma)),
        }
    }
    /// The saturation that it has under a suction of `x` Pa.
    pub fn holds(&self, x: f64) -> f64 {
        match *self {
            Closure::BrooksCorey { entry, lambda, .. } => {
                if x <= entry {
                    1.
                } else {
                    power(x / entry, -lambda)
                }
            }
            _ if x <= 0. => 1.,
            Closure::VanGenuchten { suction, n, .. } => {
                power(1. + power(x / suction, n), -(1. - 1. / n))
            }
            Closure::Gardner { suction } => exponential(-x / suction),
            Closure::Haverkamp { suction, beta, .. } => 1. / (1. + power(x / suction, beta)),
        }
    }
}

/// The table of a closure, over `s = S + Θ/E` with `Θ = ∫ k dx`: `end`, the s at which the pores are full; `full`, Θ there;
/// `unit`, E. With a second closure, G: by how much that one holds more tightly. Below the knot `low` S tells the suction.
pub(crate) struct Table {
    pub entry: f64,
    pub full: f64,
    pub unit: f64,
    pub end: f64,
    pub step: f64,
    pub low: usize,
    pub s: Vec<f64>,
    pub t: Vec<f64>,
    pub slope_s: Vec<f64>,
    pub slope_t: Vec<f64>,
    pub k: Vec<f64>,
    pub x: Vec<f64>,
    pub slope_x: Vec<f64>,
    pub g: Vec<f64>,
}
/// S = 1 − (1 − y)^bend: near where it is full, y goes as the suction itself.
struct Curve<'a> {
    closure: &'a Closure,
    bend: f64,
}
impl Curve<'_> {
    fn empty(&self, y: f64) -> f64 {
        let r = 1. - y;
        if self.bend == 1. {
            r
        } else {
            power(r, self.bend)
        }
    }
    fn share(&self, y: f64, d: f64) -> f64 {
        if self.bend == 1. { y } else { 1. - d }
    }
    fn climbs(&self, y: f64) -> f64 {
        if self.bend == 1. {
            1.
        } else {
            self.bend * power(1. - y, self.bend - 1.)
        }
    }
    fn rate(&self, y: f64) -> f64 {
        let d = self.empty(y);
        let s = self.share(y, d);
        self.closure.conducts(s, d) * self.closure.rises(s, d, 1. - y)
    }
    fn over(&self, from: f64, to: f64) -> f64 {
        let mut sum = 0.;
        for [p, w] in GAUSS {
            sum += w * self.rate(from + p * (to - from));
        }
        sum * (to - from)
    }
}
pub(crate) fn tabulate(closure: &Closure, drying: Option<&Closure>) -> Table {
    let entry = closure.entry();
    let curve = Curve {
        closure,
        bend: closure.bend(),
    };
    let knots = KNOTS as f64;
    let zeros = || vec![0.; KNOTS + 1];
    let mut theta = zeros();
    for i in 0..KNOTS {
        theta[i + 1] = theta[i] + curve.over(i as f64 / knots, (i + 1) as f64 / knots);
    }
    let full = theta[KNOTS];
    let unit = full + entry;
    let end = 1. + full / unit;
    let (mut s, mut t, mut slope_s, mut slope_t) = (zeros(), zeros(), zeros(), zeros());
    let (mut k, mut slope_x, mut g) = (zeros(), zeros(), zeros());
    let mut x = vec![f64::INFINITY; KNOTS + 1];
    let mut i = 0;
    for n in 1..KNOTS {
        let at = n as f64 / knots * end;
        while i < KNOTS - 1 {
            let y1 = (i + 1) as f64 / knots;
            if curve.share(y1, curve.empty(y1)) + theta[i + 1] / unit < at {
                i += 1;
            } else {
                break;
            }
        }
        let from = i as f64 / knots;
        let (mut low, mut high) = (from, (i + 1) as f64 / knots);
        let mut y = (low + high) / 2.;
        for _ in 0..8 {
            let value = theta[i] + curve.over(from, y);
            let flow = curve.rate(y) / unit;
            let d = curve.empty(y);
            let miss = curve.share(y, d) + value / unit - at;
            if miss > 0. {
                high = y;
            } else {
                low = y;
            }
            let next = y - miss / (curve.climbs(y) + flow);
            y = if next >= low && next <= high {
                next
            } else {
                (low + high) / 2.
            };
        }
        let d = curve.empty(y);
        let (held, up) = (curve.share(y, d), curve.climbs(y));
        s[n] = held;
        t[n] = (at - held) * unit;
        k[n] = closure.conducts(held, d);
        let flow = curve.rate(y) / unit;
        slope_s[n] = up / (up + flow);
        slope_t[n] = unit * flow / (up + flow);
        x[n] = closure.suction(held, d);
        slope_x[n] = -slope_t[n] / k[n];
        if let Some(drying) = drying {
            g[n] = drying.suction(held, d) - x[n];
        }
    }
    s[KNOTS] = 1.;
    t[KNOTS] = full;
    k[KNOTS] = 1.;
    x[KNOTS] = entry;
    if let Some(drying) = drying {
        g[KNOTS] = drying.entry() - entry;
    }
    // At the two ends the slopes may have no closed value: those of the line to the next knot do.
    let step = end / knots;
    slope_s[0] = s[1] / step;
    slope_t[0] = t[1] / step;
    slope_s[KNOTS] = (1. - s[KNOTS - 1]) / step;
    slope_t[KNOTS] = (full - t[KNOTS - 1]) / step;
    // Never steeper than what keeps the curve between two knots from going back.
    for (value, slope) in [(&s, &mut slope_s), (&t, &mut slope_t)] {
        for n in 0..=KNOTS {
            let before = if n > 0 {
                3. * (value[n] - value[n - 1]) / step
            } else {
                f64::INFINITY
            };
            let after = if n < KNOTS {
                3. * (value[n + 1] - value[n]) / step
            } else {
                f64::INFINITY
            };
            slope[n] = most(0., least(least(slope[n], before), after));
        }
    }
    slope_x[KNOTS] = -slope_t[KNOTS];
    let mut low = 1;
    while low < KNOTS && s[low] < 0.3 {
        low += 1;
    }
    Table {
        entry,
        full,
        unit,
        end,
        step,
        low,
        s,
        t,
        slope_s,
        slope_t,
        k,
        x,
        slope_x,
        g,
    }
}
impl Table {
    /// At which s the pores hold `share`: the other way round.
    pub fn where_holds(&self, share: f64) -> f64 {
        if share <= 0. {
            return 0.;
        }
        if share >= 1. {
            return self.end;
        }
        let (mut low, mut high) = (0, KNOTS);
        while high - low > 1 {
            let middle = usize::midpoint(low, high);
            if self.s[middle] <= share {
                low = middle;
            } else {
                high = middle;
            }
        }
        // In that stretch the curve is a cubic: halved until there is nothing left to halve.
        let h = self.step;
        let (a, b) = (self.s[low], self.s[low + 1]);
        let (p, q) = (self.slope_s[low] * h, self.slope_s[low + 1] * h);
        let (mut from, mut to) = (0., 1.);
        for _ in 0..54 {
            let t = (from + to) / 2.;
            let value = a + t * (p + t * (3. * (b - a) - 2. * p - q + t * (2. * (a - b) + p + q)));
            if value <= share {
                from = t;
            } else {
                to = t;
            }
        }
        (low as f64 + (from + to) / 2.) * h
    }
}
