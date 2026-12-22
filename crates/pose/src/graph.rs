//! States that play clips or blend them, and transitions on parameters,
//! events and time. The graph keeps nothing: all it remembers is one small
//! value that the host owns.

use crate::rig::{
    Layout, Rows, coordinate, entries, given, list, mix_rows, number, object, only, read_morphs,
    read_pose, whole, write_morphs, write_pose,
};
use crate::{
    COORDINATE_LIMIT, MAX_TICK, Morphs, Pose, PoseClip, PoseError, Rig, blend::nearer_signs, need,
};
use this_3d_json::Value;

pub const GRAPH_FORMAT: &str = "this.pose-graph/1";
pub const MAX_CLIPS: usize = 64;
pub const MAX_PARAMETERS: usize = 32;
pub const MAX_EVENTS: usize = 32;
pub const MAX_STATES: usize = 64;
pub const MAX_TRANSITIONS: usize = 256;
pub const MAX_CONDITIONS: usize = 8;
pub const MAX_BLEND_SAMPLES: usize = 32;
pub const MAX_GRID: usize = 8;
pub const MAX_FADE_TICKS: u32 = 3600;
pub const MAX_FADE_DEPTH: usize = 4;
pub const MAX_SMOOTH_TICKS: u32 = 3600;
pub const MAX_JOURNAL: usize = 65_536;

type Point = [f64; 2];

/// An identity against mix-ups (a state handed to another graph), not a security digest.
fn digest(text: &str) -> String {
    let (mut a, mut b) = (0x811c_9dc5_u32, 0x9747_b28c_u32);
    for c in text.encode_utf16() {
        a = (a ^ u32::from(c)).wrapping_mul(0x0100_0193);
        b = (b ^ u32::from(c)).wrapping_mul(0x5bd1_e995);
        b ^= b >> 13;
    }
    format!("{a:08x}{b:08x}")
}

/// Index of the lower neighbour and the weight of the upper one, clamped to the axis.
fn along(axis: &[f64], value: f64) -> (usize, f64) {
    let upper = axis
        .iter()
        .position(|at| *at >= value)
        .unwrap_or(axis.len() - 1);
    if upper == 0 {
        return (0, 0.0);
    }
    let part = (value - axis[upper - 1]) / (axis[upper] - axis[upper - 1]);
    (upper - 1, part.clamp(0.0, 1.0))
}

/// Twice the signed area of a triangle: positive when a, b, c turn from x toward y.
fn area(a: Point, b: Point, c: Point) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

/// Samples anywhere on two axes: their Delaunay triangles and the edges of the outline.
#[derive(Clone, Debug)]
struct Space {
    points: Vec<Point>,
    triangles: Vec<[usize; 3]>,
    outline: Vec<[usize; 2]>,
}

impl Space {
    /// Every triple whose circle holds no other point, in lexical order,
    /// unless it lies over one already taken.
    fn new(points: Vec<Point>) -> Option<Self> {
        let n = points.len();
        let extent = |k: usize| {
            let most = points.iter().map(|p| p[k]).fold(f64::MIN, f64::max);
            most - points.iter().map(|p| p[k]).fold(f64::MAX, f64::min)
        };
        let span = extent(0).max(extent(1));
        let flat = 1e-9 * span * span;
        // Two triangles are apart when an edge of one has the other wholly on its outer side.
        let apart = |s: &[usize; 3], t: &[usize; 3]| {
            (0..3).any(|k| {
                t.iter()
                    .all(|i| area(points[s[k]], points[s[(k + 1) % 3]], points[*i]) <= flat)
            })
        };
        let mut triangles: Vec<[usize; 3]> = Vec::new();
        for i in 0..n {
            for j in i + 1..n {
                for k in j + 1..n {
                    let turned = area(points[i], points[j], points[k]);
                    if turned.abs() <= flat {
                        continue;
                    }
                    let triangle = if turned > 0.0 { [i, j, k] } else { [i, k, j] };
                    let holds = (0..n).any(|at| {
                        if triangle.contains(&at) {
                            return false;
                        }
                        let p = points[at];
                        let [d, e, f] =
                            triangle.map(|q| [points[q][0] - p[0], points[q][1] - p[1]]);
                        let square = |v: Point| v[0] * v[0] + v[1] * v[1];
                        square(d) * (e[0] * f[1] - e[1] * f[0])
                            - square(e) * (d[0] * f[1] - d[1] * f[0])
                            + square(f) * (d[0] * e[1] - d[1] * e[0])
                            > flat * span * span
                    });
                    if !holds
                        && triangles
                            .iter()
                            .all(|taken| apart(taken, &triangle) || apart(&triangle, taken))
                    {
                        triangles.push(triangle);
                    }
                }
            }
        }
        // An edge that one triangle alone has is on the outline.
        let edges: Vec<[usize; 2]> = triangles
            .iter()
            .flat_map(|[a, b, c]| [[*a, *b], [*b, *c], [*c, *a]])
            .collect();
        let outline: Vec<[usize; 2]> = edges
            .iter()
            .filter(|[a, b]| !edges.contains(&[*b, *a]))
            .copied()
            .collect();
        let covered: f64 = triangles
            .iter()
            .map(|[a, b, c]| area(points[*a], points[*b], points[*c]))
            .sum();
        let enclosed: f64 = outline
            .iter()
            .map(|[a, b]| points[*a][0] * points[*b][1] - points[*b][0] * points[*a][1])
            .sum();
        let whole = !triangles.is_empty()
            && (0..n).all(|i| triangles.iter().any(|triangle| triangle.contains(&i)))
            && (covered - enclosed).abs() <= 1e-6 * span * span;
        whole.then_some(Self {
            points,
            triangles,
            outline,
        })
    }

    /// Which samples make up a place, and how much of each; the nearest place of the outline from outside.
    fn among(&self, x: f64, y: f64) -> Vec<(usize, f64)> {
        let points = &self.points;
        if let Some(exact) = points.iter().position(|p| p[0] == x && p[1] == y) {
            return vec![(exact, 1.0)];
        }
        let at = [x, y];
        let mut best = f64::NEG_INFINITY;
        let mut found: Vec<(usize, f64)> = Vec::new();
        for triangle in &self.triangles {
            let [a, b, c] = triangle.map(|i| points[i]);
            let all = area(a, b, c);
            let parts = [
                area(at, b, c) / all,
                area(a, at, c) / all,
                area(a, b, at) / all,
            ];
            let least = parts[0].min(parts[1]).min(parts[2]);
            if least > best {
                best = least;
                found = triangle.iter().copied().zip(parts).collect();
            }
        }
        if best < -1e-9 {
            let mut nearest = f64::INFINITY;
            for [i, j] in &self.outline {
                let (a, b) = (points[*i], points[*j]);
                let d = [b[0] - a[0], b[1] - a[1]];
                let t = ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]);
                let t = t.clamp(0.0, 1.0);
                let off = [a[0] + t * d[0] - x, a[1] + t * d[1] - y];
                let distance = off[0] * off[0] + off[1] * off[1];
                if distance < nearest {
                    nearest = distance;
                    found = vec![(*i, 1.0 - t), (*j, t)];
                }
            }
        }
        // In the order of the document, so that both triangles of a shared edge blend it alike.
        found.retain(|(_, part)| *part > 0.0);
        found.sort_by_key(|(i, _)| *i);
        let total: f64 = found.iter().map(|(_, part)| part).sum();
        for (_, part) in &mut found {
            *part /= total;
        }
        found
    }
}

#[derive(Clone, Debug)]
enum Play {
    Clip(usize),
    Blend {
        parameter: usize,
        at: Vec<f64>,
        clips: Vec<usize>,
    },
    Space {
        parameters: [usize; 2],
        space: Space,
        clips: Vec<usize>,
    },
    Grid {
        parameters: [usize; 2],
        xs: Vec<f64>,
        ys: Vec<f64>,
        rows: Vec<Vec<usize>>,
    },
}

#[derive(Clone, Debug)]
struct State {
    name: String,
    play: Play,
    /// Its clips go round together, whatever their lengths.
    sync: bool,
}

impl State {
    fn clips(&self) -> Vec<usize> {
        match &self.play {
            Play::Clip(clip) => vec![*clip],
            Play::Blend { clips, .. } | Play::Space { clips, .. } => clips.clone(),
            Play::Grid { rows, .. } => rows.concat(),
        }
    }

    /// The clips it plays with these parameters, and how much of each.
    fn mixture(&self, values: &[f64]) -> Vec<(usize, f64)> {
        match &self.play {
            Play::Clip(clip) => vec![(*clip, 1.0)],
            Play::Blend {
                parameter,
                at,
                clips,
            } => {
                let (i, w) = along(at, values[*parameter]);
                if w == 0.0 {
                    vec![(clips[i], 1.0)]
                } else {
                    vec![(clips[i], 1.0 - w), (clips[i + 1], w)]
                }
            }
            Play::Space {
                parameters: [x, y],
                space,
                clips,
            } => space
                .among(values[*x], values[*y])
                .into_iter()
                .map(|(i, part)| (clips[i], part))
                .collect(),
            Play::Grid {
                parameters: [x, y],
                xs,
                ys,
                rows,
            } => {
                let (i, wx) = along(xs, values[*x]);
                let (j, wy) = along(ys, values[*y]);
                let mut out = Vec::with_capacity(4);
                for (r, part) in [(j, 1.0 - wy), (j + 1, wy)] {
                    if part == 0.0 {
                        continue;
                    }
                    if wx == 0.0 {
                        out.push((rows[r][i], part));
                    } else {
                        out.push((rows[r][i], part * (1.0 - wx)));
                        out.push((rows[r][i + 1], part * wx));
                    }
                }
                out
            }
        }
    }
}

#[derive(Clone, Debug)]
struct Parameter {
    name: String,
    default: f64,
    min: f64,
    max: f64,
    smooth: Option<u32>,
}

#[derive(Clone, Copy, Debug)]
enum Condition {
    Event(usize),
    Above(usize, f64),
    Below(usize, f64),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Ease {
    Linear,
    Smooth,
}

impl Ease {
    fn read(value: Option<&Value>) -> Option<Self> {
        match value.and_then(Value::text) {
            Some("linear") => Some(Self::Linear),
            Some("smooth") => Some(Self::Smooth),
            _ => None,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Linear => "linear",
            Self::Smooth => "smooth",
        }
    }
    fn at(self, t: f64) -> f64 {
        match self {
            Self::Linear => t,
            Self::Smooth => t * t * (3.0 - 2.0 * t),
        }
    }
}

#[derive(Clone, Debug)]
struct Rule {
    /// `None` leaves any state.
    from: Option<usize>,
    to: usize,
    ticks: u32,
    ease: Ease,
    when: Vec<Condition>,
    after: Option<u32>,
    at_end: bool,
    restart: bool,
    freeze: bool,
}

/// What a fade starts from.
#[derive(Clone, Debug, PartialEq)]
enum Source {
    /// A state that goes on under it.
    Going(Box<Level>),
    /// The pose there was, held still.
    Frozen(Pose, Morphs),
}

#[derive(Clone, Debug, PartialEq)]
struct Fade {
    ticks: u32,
    ease: Ease,
    source: Source,
}

#[derive(Clone, Debug, PartialEq)]
struct Level {
    state: usize,
    since: u32,
    /// Where a state whose clips are matched is in its cycle, 0 to 1.
    phase: Option<f64>,
    fade: Option<Fade>,
}

impl Level {
    fn depth(&self) -> usize {
        match &self.fade {
            None => 0,
            Some(Fade {
                source: Source::Frozen(..),
                ..
            }) => 1,
            Some(Fade {
                source: Source::Going(under),
                ..
            }) => 1 + under.depth(),
        }
    }
}

/// Everything a graph remembers at one tick.
#[derive(Clone, Debug, PartialEq)]
pub struct GraphState {
    graph: String,
    tick: u32,
    level: Level,
    /// The smoothed parameters, in the order of the document.
    smoothed: Vec<f64>,
}

impl GraphState {
    pub fn tick(&self) -> u32 {
        self.tick
    }
}

/// A fade that is running: from which state (`None`: a pose held still), and how far, 0 to 1.
#[derive(Clone, Debug, PartialEq)]
pub struct Transition {
    pub from: Option<String>,
    pub progress: f64,
}

/// The pose of a state at its own tick.
#[derive(Clone, Debug, PartialEq)]
pub struct Posed {
    pub pose: Pose,
    pub morphs: Morphs,
    pub state: String,
    /// Ticks since that state began.
    pub elapsed: u32,
    pub transition: Option<Transition>,
}

/// What the host gave at a tick: parameters hold until the next entry that has some, events are of their tick alone.
#[derive(Clone, Debug, Default)]
pub struct Entry {
    pub tick: u32,
    pub parameters: Option<Vec<(String, f64)>>,
    pub events: Vec<String>,
}

/// A document that was checked once.
#[derive(Clone, Debug)]
pub struct PoseGraph {
    signature: String,
    rig: Rig,
    clips: Vec<(String, PoseClip)>,
    rows: Vec<Option<Rows>>,
    layout: Layout,
    parameters: Vec<Parameter>,
    events: Vec<String>,
    states: Vec<State>,
    initial: usize,
    rules: Vec<Rule>,
}

/// What a reader of the document has admitted so far.
struct Reader<'a> {
    clips: &'a [(String, PoseClip)],
    parameters: &'a [Parameter],
    events: &'a [String],
}

impl Reader<'_> {
    fn clip(&self, value: Option<&Value>, path: String) -> Result<usize, PoseError> {
        let found = value
            .and_then(Value::text)
            .and_then(|name| self.clips.iter().position(|(own, _)| own == name));
        need(found.is_some(), path, "unknown clip")?;
        Ok(found.unwrap_or_default())
    }

    fn parameter(&self, value: Option<&Value>, path: String) -> Result<usize, PoseError> {
        let found = value
            .and_then(Value::text)
            .and_then(|name| self.parameters.iter().position(|own| own.name == name));
        need(found.is_some(), path, "unknown parameter")?;
        Ok(found.unwrap_or_default())
    }

    fn two(&self, value: Option<&Value>, path: &str) -> Result<[usize; 2], PoseError> {
        let pair = value
            .and_then(Value::list)
            .filter(|list| list.len() == 2 && list[0] != list[1]);
        need(pair.is_some(), path, "expected two distinct parameters")?;
        let pair = pair.unwrap_or(&[]);
        Ok([
            self.parameter(pair.first(), format!("{path}[0]"))?,
            self.parameter(pair.get(1), format!("{path}[1]"))?,
        ])
    }

    /// Clips that are matched go round together: each must be a cycle.
    fn matched(&self, body: &Value, path: &str, clips: &[usize]) -> Result<bool, PoseError> {
        let at = format!("{path}.sync");
        match body.get("sync") {
            None => Ok(false),
            Some(Value::Bool(sync)) => {
                let open = clips.iter().find(|clip| !self.clips[**clip].1.loops());
                if let (true, Some(open)) = (sync, open) {
                    let name = &self.clips[*open].0;
                    need(
                        false,
                        at,
                        format_args!("clip {name} does not loop, so it has no phase to match"),
                    )?;
                }
                Ok(*sync)
            }
            Some(_) => {
                need(false, at, "expected a boolean")?;
                Ok(false)
            }
        }
    }

    fn state(&self, name: &str, state: &Value, path: &str) -> Result<State, PoseError> {
        let kinds = ["clip", "blend", "grid", "space"];
        let fields = only(Some(state), &kinds, path)?;
        need(
            fields.len() == 1,
            path,
            "expected exactly one of clip, blend, grid or space",
        )?;
        let (kind, body) = &fields[0];
        let at = format!("{path}.{kind}");
        let (play, sync) = match kind.as_str() {
            "clip" => (Play::Clip(self.clip(Some(body), at)?), false),
            "blend" => self.blend(body, &at)?,
            "space" => self.space(body, &at)?,
            _ => self.grid(body, &at)?,
        };
        Ok(State {
            name: name.to_owned(),
            play,
            sync,
        })
    }

    fn blend(&self, body: &Value, at: &str) -> Result<(Play, bool), PoseError> {
        only(Some(body), &["parameter", "samples", "sync"], at)?;
        let samples = body.get("samples").and_then(Value::list);
        need(
            samples.is_some(),
            format_args!("{at}.samples"),
            "expected a list of samples",
        )?;
        let samples = samples.unwrap_or(&[]);
        for (i, sample) in samples.iter().enumerate() {
            only(Some(sample), &["at", "clip"], &format!("{at}.samples[{i}]"))?;
        }
        let places: Vec<_> = samples.iter().map(|sample| sample.get("at")).collect();
        let places = axis(&places, &format!("{at}.samples"), MAX_BLEND_SAMPLES)?;
        let clips = samples
            .iter()
            .enumerate()
            .map(|(i, sample)| self.clip(sample.get("clip"), format!("{at}.samples[{i}].clip")))
            .collect::<Result<Vec<_>, _>>()?;
        let parameter = self.parameter(body.get("parameter"), format!("{at}.parameter"))?;
        let sync = self.matched(body, at, &clips)?;
        let play = Play::Blend {
            parameter,
            at: places,
            clips,
        };
        Ok((play, sync))
    }

    fn space(&self, body: &Value, at: &str) -> Result<(Play, bool), PoseError> {
        only(Some(body), &["parameters", "samples", "sync"], at)?;
        let parameters = self.two(body.get("parameters"), &format!("{at}.parameters"))?;
        let samples = body.get("samples").and_then(Value::list).unwrap_or(&[]);
        need(
            (3..=MAX_BLEND_SAMPLES).contains(&samples.len()),
            format_args!("{at}.samples"),
            format_args!("expected 3 to {MAX_BLEND_SAMPLES} samples"),
        )?;
        let mut points: Vec<Point> = Vec::with_capacity(samples.len());
        for (i, sample) in samples.iter().enumerate() {
            only(Some(sample), &["at", "clip"], &format!("{at}.samples[{i}]"))?;
            let place = sample
                .get("at")
                .and_then(Value::list)
                .filter(|list| list.len() == 2)
                .and_then(|list| Some([coordinate(list.first())?, coordinate(list.get(1))?]));
            need(
                place.is_some(),
                format_args!("{at}.samples[{i}].at"),
                "expected a bounded place on both axes",
            )?;
            points.push(place.unwrap_or_default());
        }
        let clips = samples
            .iter()
            .enumerate()
            .map(|(i, sample)| self.clip(sample.get("clip"), format!("{at}.samples[{i}].clip")))
            .collect::<Result<Vec<_>, _>>()?;
        let space = Space::new(points);
        let Some(space) = space else {
            return Err(PoseError(format!(
                "pose-graph: {at}.samples: the samples are too close to one line, or to each other"
            )));
        };
        let sync = self.matched(body, at, &clips)?;
        let play = Play::Space {
            parameters,
            space,
            clips,
        };
        Ok((play, sync))
    }

    fn grid(&self, body: &Value, at: &str) -> Result<(Play, bool), PoseError> {
        only(Some(body), &["parameters", "xs", "ys", "clips", "sync"], at)?;
        let parameters = self.two(body.get("parameters"), &format!("{at}.parameters"))?;
        let line = |key: &str| {
            let values: Vec<_> = body
                .get(key)
                .and_then(Value::list)
                .unwrap_or(&[])
                .iter()
                .map(Some)
                .collect();
            axis(&values, &format!("{at}.{key}"), MAX_GRID)
        };
        let (xs, ys) = (line("xs")?, line("ys")?);
        let lines: Vec<&[Value]> = body
            .get("clips")
            .and_then(Value::list)
            .unwrap_or(&[])
            .iter()
            .map(|row| row.list().unwrap_or(&[]))
            .collect();
        need(
            lines.len() == ys.len() && lines.iter().all(|row| row.len() == xs.len()),
            format_args!("{at}.clips"),
            "expected one row per y value, each with one clip per x value",
        )?;
        let mut rows = Vec::with_capacity(lines.len());
        for (j, row) in lines.iter().enumerate() {
            let row = row
                .iter()
                .enumerate()
                .map(|(i, clip)| self.clip(Some(clip), format!("{at}.clips[{j}][{i}]")))
                .collect::<Result<Vec<_>, _>>()?;
            rows.push(row);
        }
        let sync = self.matched(body, at, &rows.concat())?;
        let play = Play::Grid {
            parameters,
            xs,
            ys,
            rows,
        };
        Ok((play, sync))
    }

    fn condition(&self, value: &Value, path: &str) -> Result<Condition, PoseError> {
        if let Some(event) = value.get("event") {
            only(Some(value), &["event"], path)?;
            let found = event
                .text()
                .and_then(|name| self.events.iter().position(|own| own == name));
            need(
                found.is_some(),
                format_args!("{path}.event"),
                "unknown event",
            )?;
            return Ok(Condition::Event(found.unwrap_or_default()));
        }
        only(Some(value), &["parameter", "above", "below"], path)?;
        let parameter = self.parameter(value.get("parameter"), format!("{path}.parameter"))?;
        let condition = match (value.get("above"), value.get("below")) {
            (Some(above), None) => {
                coordinate(Some(above)).map(|bound| Condition::Above(parameter, bound))
            }
            (None, Some(below)) => {
                coordinate(Some(below)).map(|bound| Condition::Below(parameter, bound))
            }
            _ => None,
        };
        condition.ok_or_else(|| {
            PoseError(format!(
                "pose-graph: {path}: expected exactly one finite bound, above or below"
            ))
        })
    }

    fn rule(&self, value: &Value, path: &str, states: &[State]) -> Result<Rule, PoseError> {
        let fields = [
            "from",
            "to",
            "ticks",
            "ease",
            "when",
            "afterTicks",
            "atEnd",
            "restart",
            "freeze",
        ];
        only(Some(value), &fields, path)?;
        let state = |key: &str| {
            value
                .get(key)
                .and_then(Value::text)
                .and_then(|name| states.iter().position(|state| state.name == name))
        };
        let any = value.get("from").and_then(Value::text) == Some("*");
        let from = state("from").filter(|_| !any);
        need(
            any || from.is_some(),
            format_args!("{path}.from"),
            "unknown state",
        )?;
        let to = state("to");
        need(to.is_some(), format_args!("{path}.to"), "unknown state")?;
        let to = to.unwrap_or_default();
        let itself = from == Some(to);
        let restart = value.get("restart");
        need(
            restart.is_none_or(|flag| *flag == Value::Bool(true) && (itself || any)),
            format_args!("{path}.restart"),
            "only a transition into the state it is in starts it again",
        )?;
        need(
            !itself || restart.is_some(),
            format_args!("{path}.to"),
            "a transition leaves its state",
        )?;
        let ticks = whole(value.get("ticks"), 0, MAX_FADE_TICKS);
        need(
            ticks.is_some(),
            format_args!("{path}.ticks"),
            format_args!("expected 0 to {MAX_FADE_TICKS} ticks"),
        )?;
        let ticks = ticks.unwrap_or_default();
        let ease = match value.get("ease") {
            None => Some(Ease::Linear),
            curve => Ease::read(curve),
        };
        need(
            ease.is_some(),
            format_args!("{path}.ease"),
            "expected linear or smooth",
        )?;
        let freeze = value.get("freeze");
        need(
            freeze.is_none_or(|flag| *flag == Value::Bool(true) && ticks > 0),
            format_args!("{path}.freeze"),
            "only a fade has a source to freeze",
        )?;
        let when = match value.get("when") {
            None => Some(&[][..]),
            Some(list) => list.list(),
        }
        .filter(|list| list.len() <= MAX_CONDITIONS);
        need(
            when.is_some(),
            format_args!("{path}.when"),
            format_args!("expected at most {MAX_CONDITIONS} conditions"),
        )?;
        let when = when
            .unwrap_or(&[])
            .iter()
            .enumerate()
            .map(|(i, condition)| self.condition(condition, &format!("{path}.when[{i}]")))
            .collect::<Result<Vec<_>, _>>()?;
        let after = whole(value.get("afterTicks"), 0, MAX_TICK);
        need(
            value.get("afterTicks").is_none() || after.is_some(),
            format_args!("{path}.afterTicks"),
            "expected a number of ticks",
        )?;
        let at_end = value.get("atEnd");
        let ends = from.is_some_and(
            |from| matches!(states[from].play, Play::Clip(clip) if !self.clips[clip].1.loops()),
        );
        need(
            at_end.is_none_or(|flag| *flag == Value::Bool(true) && ends),
            format_args!("{path}.atEnd"),
            "only a state playing one clip that does not loop has an end",
        )?;
        // Without a condition a transition would fire on the tick after its state began.
        need(
            !when.is_empty() || after.is_some() || at_end.is_some(),
            path,
            "a transition needs a condition",
        )?;
        Ok(Rule {
            from,
            to,
            ticks,
            ease: ease.unwrap_or(Ease::Linear),
            when,
            after,
            at_end: at_end.is_some(),
            restart: restart.is_some(),
            freeze: freeze.is_some(),
        })
    }
}

fn axis(values: &[Option<&Value>], path: &str, max: usize) -> Result<Vec<f64>, PoseError> {
    let read: Option<Vec<f64>> = values.iter().map(|value| coordinate(*value)).collect();
    let read = read.filter(|list| {
        (2..=max).contains(&list.len()) && list.windows(2).all(|pair| pair[1] > pair[0])
    });
    need(
        read.is_some(),
        path,
        format_args!("expected 2 to {max} strictly increasing values"),
    )?;
    Ok(read.unwrap_or_default())
}

fn text(value: &str) -> Value {
    Value::Text(value.to_owned())
}

fn count(value: u32) -> Value {
    Value::Number(f64::from(value))
}

/// What sampling one state value needs on the way.
struct Work<'a> {
    tick: u32,
    values: &'a [f64],
    /// Rows that nothing uses at the moment.
    free: Vec<Vec<f64>>,
    /// The clips that had a part in the pose.
    used: Vec<usize>,
}

impl PoseGraph {
    /// Check a document once. A refusal names the path of the fault.
    pub fn read(document: &str) -> Result<Self, PoseError> {
        let value: Value = serde_json::from_str(document)
            .map_err(|_| PoseError("pose-graph: graph: not JSON".to_owned()))?;
        Self::admit(&value)
    }

    pub fn admit(document: &Value) -> Result<Self, PoseError> {
        let fields = [
            "format",
            "rig",
            "clips",
            "parameters",
            "events",
            "states",
            "initial",
            "transitions",
        ];
        only(Some(document), &fields, "graph")?;
        need(
            document.get("format").and_then(Value::text) == Some(GRAPH_FORMAT),
            "graph.format",
            format_args!("expected {GRAPH_FORMAT}"),
        )?;
        let rig = Rig::read_at(document.get("rig"), "graph.rig")?;
        let mut clips = Vec::new();
        let list = entries(document.get("clips"), MAX_CLIPS, "graph.clips")?;
        need(
            !list.is_empty(),
            "graph.clips",
            "expected at least one clip",
        )?;
        for (name, clip) in list {
            let clip = PoseClip::read_at(Some(clip), &format!("graph.clips.{name}"), &rig)?;
            clips.push((name.clone(), clip));
        }
        let parameters = Self::read_parameters(document)?;
        let events = Self::read_events(document)?;
        let reader = Reader {
            clips: &clips,
            parameters: &parameters,
            events: &events,
        };
        let list = entries(document.get("states"), MAX_STATES, "graph.states")?;
        need(
            !list.is_empty(),
            "graph.states",
            "expected at least one state",
        )?;
        let mut states: Vec<State> = Vec::with_capacity(list.len());
        let mut played: Vec<usize> = Vec::new();
        for (name, state) in list {
            let path = format!("graph.states.{name}");
            need(name != "*", &path, "that name stands for any state")?;
            let state = reader.state(name, state, &path)?;
            // One graph poses one set of bones: a fade between two states is then defined everywhere.
            for clip in state.clips() {
                let first = *played.first().unwrap_or(&clip);
                need(
                    clips[clip].1.poses_like(&clips[first].1),
                    &path,
                    format_args!(
                        "clip {} does not pose the same bones and channels as the rest of the graph",
                        clips[clip].0
                    ),
                )?;
                if !played.contains(&clip) {
                    played.push(clip);
                }
            }
            states.push(state);
        }
        let initial = document
            .get("initial")
            .and_then(Value::text)
            .and_then(|name| states.iter().position(|state| state.name == name));
        need(initial.is_some(), "graph.initial", "unknown state")?;
        let list = match given(document, "transitions") {
            None => Some(&[][..]),
            Some(list) => list.list(),
        }
        .filter(|list| list.len() <= MAX_TRANSITIONS);
        need(
            list.is_some(),
            "graph.transitions",
            format_args!("expected at most {MAX_TRANSITIONS} transitions"),
        )?;
        let rules = list
            .unwrap_or(&[])
            .iter()
            .enumerate()
            .map(|(i, rule)| reader.rule(rule, &format!("graph.transitions[{i}]"), &states))
            .collect::<Result<Vec<_>, _>>()?;

        let mut morphs: Vec<String> = Vec::new();
        for clip in &played {
            for (name, _) in clips[*clip].1.weighs() {
                if !morphs.contains(name) {
                    morphs.push(name.clone());
                }
            }
        }
        let layout = Layout::new(&rig, clips[played[0]].1.first(), morphs);
        let rows = clips
            .iter()
            .enumerate()
            .map(|(i, (_, clip))| played.contains(&i).then(|| Rows::new(clip, &layout)))
            .collect();
        let mut graph = Self {
            signature: String::new(),
            rig,
            clips,
            rows,
            layout,
            parameters,
            events,
            states,
            initial: initial.unwrap_or_default(),
            rules,
        };
        graph.signature = digest(&graph.document());
        Ok(graph)
    }

    fn read_parameters(document: &Value) -> Result<Vec<Parameter>, PoseError> {
        let none = Value::Pairs(Vec::new());
        let given = given(document, "parameters").unwrap_or(&none);
        let mut out = Vec::new();
        for (name, value) in entries(Some(given), MAX_PARAMETERS, "graph.parameters")? {
            let at = format!("graph.parameters.{name}");
            only(Some(value), &["default", "min", "max", "smooth"], &at)?;
            let range = coordinate(value.get("min")).and_then(|min| {
                let max = number(value.get("max"), min, COORDINATE_LIMIT)?;
                Some((min, max, number(value.get("default"), min, max)?))
            });
            need(
                range.is_some(),
                &at,
                "expected finite min <= default <= max",
            )?;
            let (min, max, default) = range.unwrap_or_default();
            let smooth = whole(value.get("smooth"), 2, MAX_SMOOTH_TICKS);
            need(
                value.get("smooth").is_none() || smooth.is_some(),
                format_args!("{at}.smooth"),
                format_args!("expected 2 to {MAX_SMOOTH_TICKS} ticks"),
            )?;
            out.push(Parameter {
                name: name.clone(),
                default,
                min,
                max,
                smooth,
            });
        }
        Ok(out)
    }

    fn read_events(document: &Value) -> Result<Vec<String>, PoseError> {
        let names: Option<Vec<String>> = match given(document, "events") {
            None => Some(Vec::new()),
            Some(list) => list.list().and_then(|list| {
                list.iter()
                    .map(|name| name.text().map(str::to_owned))
                    .collect()
            }),
        };
        let names = names.filter(|names| {
            names.len() <= MAX_EVENTS
                && names.iter().enumerate().all(|(i, name)| {
                    (1..=120).contains(&name.encode_utf16().count()) && !names[..i].contains(name)
                })
        });
        need(
            names.is_some(),
            "graph.events",
            format_args!("expected at most {MAX_EVENTS} distinct names"),
        )?;
        Ok(names.unwrap_or_default())
    }

    /// Identifies the document; a state carries it. The web package gives the same.
    pub fn signature(&self) -> &str {
        &self.signature
    }

    pub fn rig(&self) -> &Rig {
        &self.rig
    }

    /// The document with every default written out, as the web package writes it.
    pub fn document(&self) -> String {
        let clip = |i: &usize| text(&self.clips[*i].0);
        let parameter = |i: &usize| text(&self.parameters[*i].name);
        let state = |state: &State| {
            let sync = |mut pairs: Vec<(&'static str, Value)>| {
                if state.sync {
                    pairs.push(("sync", Value::Bool(true)));
                }
                object(pairs)
            };
            let sample = |at: Value, own: &usize| object(vec![("at", at), ("clip", clip(own))]);
            match &state.play {
                Play::Clip(own) => object(vec![("clip", clip(own))]),
                Play::Blend {
                    parameter: own,
                    at,
                    clips,
                } => {
                    let samples = at
                        .iter()
                        .zip(clips)
                        .map(|(at, own)| sample(Value::Number(*at), own))
                        .collect();
                    let body = sync(vec![
                        ("parameter", parameter(own)),
                        ("samples", Value::List(samples)),
                    ]);
                    object(vec![("blend", body)])
                }
                Play::Space {
                    parameters,
                    space,
                    clips,
                } => {
                    let samples = space
                        .points
                        .iter()
                        .zip(clips)
                        .map(|(at, own)| sample(list(at), own))
                        .collect();
                    let body = sync(vec![
                        (
                            "parameters",
                            Value::List(parameters.iter().map(parameter).collect()),
                        ),
                        ("samples", Value::List(samples)),
                    ]);
                    object(vec![("space", body)])
                }
                Play::Grid {
                    parameters,
                    xs,
                    ys,
                    rows,
                } => {
                    let rows = rows
                        .iter()
                        .map(|row| Value::List(row.iter().map(clip).collect()))
                        .collect();
                    let body = sync(vec![
                        (
                            "parameters",
                            Value::List(parameters.iter().map(parameter).collect()),
                        ),
                        ("xs", list(xs)),
                        ("ys", list(ys)),
                        ("clips", Value::List(rows)),
                    ]);
                    object(vec![("grid", body)])
                }
            }
        };
        let mut pairs = vec![
            ("format", text(GRAPH_FORMAT)),
            ("rig", self.rig.write()),
            (
                "clips",
                Value::Pairs(
                    self.clips
                        .iter()
                        .map(|(name, clip)| (name.clone(), clip.write()))
                        .collect(),
                ),
            ),
            (
                "parameters",
                Value::Pairs(
                    self.parameters
                        .iter()
                        .map(|own| {
                            let mut pairs = vec![
                                ("default", Value::Number(own.default)),
                                ("min", Value::Number(own.min)),
                                ("max", Value::Number(own.max)),
                            ];
                            if let Some(ticks) = own.smooth {
                                pairs.push(("smooth", count(ticks)));
                            }
                            (own.name.clone(), object(pairs))
                        })
                        .collect(),
                ),
            ),
        ];
        if !self.events.is_empty() {
            pairs.push((
                "events",
                Value::List(self.events.iter().map(|name| text(name)).collect()),
            ));
        }
        pairs.push((
            "states",
            Value::Pairs(
                self.states
                    .iter()
                    .map(|own| (own.name.clone(), state(own)))
                    .collect(),
            ),
        ));
        pairs.push(("initial", text(&self.states[self.initial].name)));
        pairs.push((
            "transitions",
            Value::List(
                self.rules
                    .iter()
                    .map(|rule| self.write_rule(rule))
                    .collect(),
            ),
        ));
        object(pairs).json(false)
    }

    fn write_rule(&self, rule: &Rule) -> Value {
        let when = |condition: &Condition| match *condition {
            Condition::Event(i) => object(vec![("event", text(&self.events[i]))]),
            Condition::Above(i, bound) => object(vec![
                ("parameter", text(&self.parameters[i].name)),
                ("above", Value::Number(bound)),
            ]),
            Condition::Below(i, bound) => object(vec![
                ("parameter", text(&self.parameters[i].name)),
                ("below", Value::Number(bound)),
            ]),
        };
        let from = rule.from.map_or("*", |from| &self.states[from].name);
        let mut pairs = vec![
            ("from", text(from)),
            ("to", text(&self.states[rule.to].name)),
            ("ticks", count(rule.ticks)),
            ("ease", text(rule.ease.name())),
            ("when", Value::List(rule.when.iter().map(when).collect())),
        ];
        if let Some(ticks) = rule.after {
            pairs.push(("afterTicks", count(ticks)));
        }
        for (key, flag) in [
            ("atEnd", rule.at_end),
            ("restart", rule.restart),
            ("freeze", rule.freeze),
        ] {
            if flag {
                pairs.push((key, Value::Bool(true)));
            }
        }
        object(pairs)
    }

    fn smoothed(&self) -> impl Iterator<Item = (usize, &Parameter, u32)> {
        self.parameters
            .iter()
            .enumerate()
            .filter_map(|(i, own)| own.smooth.map(|ticks| (i, own, ticks)))
    }

    /// The state at tick 0: the initial state, begun at tick 0, with no fade.
    pub fn initial(&self) -> GraphState {
        GraphState {
            graph: self.signature.clone(),
            tick: 0,
            level: self.begin(self.initial, 0, None),
            smoothed: self.smoothed().map(|(_, own, _)| own.default).collect(),
        }
    }

    fn begin(&self, state: usize, since: u32, fade: Option<Fade>) -> Level {
        Level {
            state,
            since,
            phase: self.states[state].sync.then_some(0.0),
            fade,
        }
    }

    fn values(&self, parameters: &[(&str, f64)]) -> Result<Vec<f64>, PoseError> {
        for (name, _) in parameters {
            need(
                self.parameters.iter().any(|own| own.name == *name),
                format_args!("parameters.{name}"),
                "unknown field",
            )?;
        }
        let mut out = Vec::with_capacity(self.parameters.len());
        for own in &self.parameters {
            let value = parameters
                .iter()
                .rev()
                .find(|(name, _)| *name == own.name)
                .map_or(own.default, |(_, value)| *value);
            need(
                value.is_finite(),
                format_args!("parameters.{}", own.name),
                "expected a finite number",
            )?;
            out.push(value.max(own.min).min(own.max));
        }
        Ok(out)
    }

    fn belongs(&self, state: &GraphState) -> Result<(), PoseError> {
        need(
            state.graph == self.signature,
            "state.graph",
            "this state belongs to another graph",
        )
    }

    /// One tick later: fades that end are dropped with all they held, and
    /// every matched state goes on in its cycle.
    fn carry(&self, level: &Level, tick: u32, values: &[f64]) -> Level {
        let phase = level.phase.map(|phase| {
            // The cycle of a mixture lasts the mean of its clips' cycles, by their shares.
            let cycle = self.states[level.state]
                .mixture(values)
                .iter()
                .fold(0.0, |sum, (clip, part)| {
                    sum + part * f64::from(self.clips[*clip].1.length())
                });
            let next = phase + 1.0 / cycle;
            if next >= 1.0 {
                next - next.floor()
            } else {
                next
            }
        });
        let fade = level
            .fade
            .as_ref()
            .filter(|fade| tick < level.since + fade.ticks)
            .map(|fade| Fade {
                source: match &fade.source {
                    Source::Going(under) => {
                        Source::Going(Box::new(self.carry(under, tick, values)))
                    }
                    held @ Source::Frozen(..) => held.clone(),
                },
                ..*fade
            });
        Level {
            phase,
            fade,
            ..*level
        }
    }

    /// The state one tick later. Transitions leaving the current state are
    /// tried in document order with the parameters and the events of that
    /// tick; the first that holds starts.
    pub fn advance(
        &self,
        state: &GraphState,
        parameters: &[(&str, f64)],
        events: &[&str],
    ) -> Result<GraphState, PoseError> {
        self.belongs(state)?;
        let mut values = self.values(parameters)?;
        need(
            events.len() <= MAX_EVENTS,
            "events",
            format_args!("expected at most {MAX_EVENTS} names"),
        )?;
        for event in events {
            need(
                self.events.iter().any(|own| own == event),
                format_args!("events.{event}"),
                "unknown event",
            )?;
        }
        need(
            state.tick < MAX_TICK,
            "state.tick",
            "the clock is exhausted",
        )?;
        let tick = state.tick + 1;
        let mut smoothed = Vec::with_capacity(state.smoothed.len());
        for ((i, own, ticks), before) in self.smoothed().zip(&state.smoothed) {
            // Each tick covers one part of the way that is left, and lands when next to nothing is.
            let goal = values[i];
            let next = before + (goal - before) / f64::from(ticks);
            values[i] = if (goal - next).abs() <= 1e-9 * (own.max - own.min) {
                goal
            } else {
                next
            };
            smoothed.push(values[i]);
        }
        let mut level = self.carry(&state.level, tick, &values);
        let elapsed = tick - level.since;
        let given = |i: usize| events.contains(&self.events[i].as_str());
        let holds = |rule: &&Rule| {
            rule.from.is_none_or(|from| from == level.state)
                && (rule.from.is_some() || rule.to != level.state || rule.restart)
                && rule.after.is_none_or(|ticks| elapsed >= ticks)
                && (!rule.at_end
                    || matches!(self.states[level.state].play,
                        Play::Clip(clip) if elapsed >= self.clips[clip].1.length()))
                && rule.when.iter().all(|condition| match *condition {
                    Condition::Event(i) => given(i),
                    Condition::Above(i, bound) => values[i] > bound,
                    Condition::Below(i, bound) => values[i] < bound,
                })
        };
        if let Some(rule) = self.rules.iter().find(holds) {
            // Where fades are nested as deep as they may be, or when it asks for it, a fade starts from the
            // pose of this tick, held still, instead of from states that go on.
            let fade = (rule.ticks > 0).then(|| {
                let source = if rule.freeze || level.depth() >= MAX_FADE_DEPTH {
                    let (pose, morphs) = self.sample(&level, tick, &values);
                    Source::Frozen(pose, morphs)
                } else {
                    Source::Going(Box::new(level.clone()))
                };
                Fade {
                    ticks: rule.ticks,
                    ease: rule.ease,
                    source,
                }
            });
            level = self.begin(rule.to, tick, fade);
        }
        Ok(GraphState {
            graph: state.graph.clone(),
            tick,
            level,
            smoothed,
        })
    }

    fn row(&self, free: &mut Vec<Vec<f64>>) -> Vec<f64> {
        free.pop().unwrap_or_else(|| vec![0.0; self.layout.width])
    }

    /// The row of the state of a level by itself, whatever it fades from.
    fn play(&self, level: &Level, out: &mut [f64], work: &mut Work) {
        let Work {
            tick,
            values,
            free,
            used,
        } = work;
        let turns = self.layout.turns;
        let mut clip = |id: usize, into: &mut [f64]| {
            let own = &self.clips[id].1;
            // By its own count of ticks, or where the cycle it shares is.
            let local = level.phase.map_or_else(
                || f64::from(own.local(*tick - level.since)),
                |phase| phase * f64::from(own.length()),
            );
            used.push(id);
            if let Some(rows) = &self.rows[id] {
                rows.sample(into, local, turns);
            }
        };
        let mut other = self.row(free);
        match &self.states[level.state].play {
            Play::Clip(id) => clip(*id, out),
            Play::Blend {
                parameter,
                at,
                clips,
            } => {
                let (i, w) = along(at, values[*parameter]);
                clip(clips[i], out);
                if w > 0.0 {
                    clip(clips[i + 1], &mut other);
                    mix_rows(out, &other, w, turns);
                }
            }
            Play::Space {
                parameters: [x, y],
                space,
                clips,
            } => {
                // Each sample joins the ones before it with its share of what is there so far.
                let mut sum = 0.0;
                for (i, part) in space.among(values[*x], values[*y]) {
                    if sum == 0.0 {
                        clip(clips[i], out);
                    } else {
                        clip(clips[i], &mut other);
                        mix_rows(out, &other, part / (sum + part), turns);
                    }
                    sum += part;
                }
            }
            Play::Grid {
                parameters: [x, y],
                xs,
                ys,
                rows,
            } => {
                // Along x in the two neighbouring rows, then along y between them.
                let (i, wx) = along(xs, values[*x]);
                let (j, wy) = along(ys, values[*y]);
                let mut line = |r: usize, into: &mut [f64]| {
                    clip(rows[r][i], into);
                    if wx > 0.0 {
                        clip(rows[r][i + 1], &mut other);
                        mix_rows(into, &other, wx, turns);
                    }
                };
                line(j, out);
                if wy > 0.0 {
                    let mut upper = self.row(free);
                    line(j + 1, &mut upper);
                    mix_rows(out, &upper, wy, turns);
                    free.push(upper);
                }
            }
        }
        free.push(other);
    }

    fn sample_level(&self, level: &Level, out: &mut [f64], work: &mut Work) {
        let elapsed = work.tick - level.since;
        let Some(fade) = level.fade.as_ref().filter(|fade| elapsed < fade.ticks) else {
            self.play(level, out, work);
            return;
        };
        match &fade.source {
            Source::Going(under) => self.sample_level(under, out, work),
            Source::Frozen(pose, morphs) => out.copy_from_slice(&self.layout.row(pose, morphs)),
        }
        // On its first tick a fade is what it leaves, and nothing of the state it goes to.
        let progress = fade.ease.at(f64::from(elapsed) / f64::from(fade.ticks));
        if progress > 0.0 {
            let mut own = self.row(&mut work.free);
            self.play(level, &mut own, work);
            mix_rows(out, &own, progress, self.layout.turns);
            work.free.push(own);
        }
    }

    fn sample(&self, level: &Level, tick: u32, values: &[f64]) -> (Pose, Morphs) {
        let mut row = vec![0.0; self.layout.width];
        let mut work = Work {
            tick,
            values,
            free: Vec::new(),
            used: Vec::new(),
        };
        self.sample_level(level, &mut row, &mut work);
        // Only what the clips at work weigh, and what a held pose brought.
        let mut kept: Vec<&str> = Vec::new();
        let mut deepest = level;
        while let Some(fade) = &deepest.fade {
            match &fade.source {
                Source::Going(under) => deepest = under,
                Source::Frozen(_, morphs) => {
                    kept.extend(morphs.iter().map(|(name, _)| name.as_str()));
                    break;
                }
            }
        }
        for clip in work.used {
            kept.extend(
                self.clips[clip]
                    .1
                    .weighs()
                    .iter()
                    .map(|(name, _)| name.as_str()),
            );
        }
        let morphs = self.layout.weights(&row, |name| kept.contains(&name));
        (self.layout.pose(&row), morphs)
    }

    /// The pose of a state at its own tick. With `previous`, each rotation
    /// keeps the sign nearer to that pose. A smoothed parameter is the one of
    /// the state.
    pub fn pose(
        &self,
        state: &GraphState,
        parameters: &[(&str, f64)],
        previous: Option<&Pose>,
    ) -> Result<Posed, PoseError> {
        self.belongs(state)?;
        let mut values = self.values(parameters)?;
        for ((i, ..), value) in self.smoothed().zip(&state.smoothed) {
            values[i] = *value;
        }
        let level = &state.level;
        let (mut pose, morphs) = self.sample(level, state.tick, &values);
        if let Some(previous) = previous {
            nearer_signs(&mut pose, previous)?;
        }
        let elapsed = state.tick - level.since;
        Ok(Posed {
            pose,
            morphs,
            state: self.states[level.state].name.clone(),
            elapsed,
            transition: level.fade.as_ref().map(|fade| Transition {
                from: match &fade.source {
                    Source::Going(under) => Some(self.states[under.state].name.clone()),
                    Source::Frozen(..) => None,
                },
                progress: f64::from(elapsed) / f64::from(fade.ticks),
            }),
        })
    }

    /// The state at `tick` rebuilt from tick 0, from what the host gave.
    pub fn replay(&self, journal: &[Entry], tick: u32) -> Result<GraphState, PoseError> {
        need(
            journal.len() <= MAX_JOURNAL,
            "journal",
            format_args!("expected at most {MAX_JOURNAL} entries"),
        )?;
        for (i, entry) in journal.iter().enumerate() {
            let after = if i == 0 { 0 } else { journal[i - 1].tick };
            need(
                entry.tick > after && entry.tick <= MAX_TICK,
                format_args!("journal[{i}].tick"),
                "entries start at tick 1 and increase strictly",
            )?;
        }
        need(tick <= MAX_TICK, "tick", "expected a tick")?;
        let mut state = self.initial();
        let mut parameters: Vec<(&str, f64)> = Vec::new();
        let mut entries = journal.iter().peekable();
        while state.tick < tick {
            let entry = entries.next_if(|entry| entry.tick == state.tick + 1);
            if let Some(given) = entry.and_then(|entry| entry.parameters.as_ref()) {
                parameters = given.iter().map(|(name, v)| (name.as_str(), *v)).collect();
            }
            let events: Vec<&str> = entry.map_or(Vec::new(), |entry| {
                entry.events.iter().map(String::as_str).collect()
            });
            state = self.advance(&state, &parameters, &events)?;
        }
        Ok(state)
    }

    fn write_level(&self, level: &Level) -> Vec<(&'static str, Value)> {
        let mut pairs = vec![
            ("state", text(&self.states[level.state].name)),
            ("since", count(level.since)),
        ];
        if let Some(phase) = level.phase {
            pairs.push(("phase", Value::Number(phase)));
        }
        let fade = level.fade.as_ref().map_or(Value::Null, |fade| {
            let source = match &fade.source {
                Source::Going(under) => ("from", object(self.write_level(under))),
                Source::Frozen(pose, morphs) => (
                    "frozen",
                    object(vec![
                        ("pose", write_pose(pose)),
                        ("morphs", write_morphs(morphs)),
                    ]),
                ),
            };
            object(vec![
                ("ticks", count(fade.ticks)),
                ("ease", text(fade.ease.name())),
                source,
            ])
        });
        pairs.push(("fade", fade));
        pairs
    }

    /// A state as JSON text, the one `encodeGraphState` gives.
    pub fn encode(&self, state: &GraphState) -> Result<String, PoseError> {
        self.belongs(state)?;
        let mut pairs = vec![("graph", text(&state.graph)), ("tick", count(state.tick))];
        pairs.extend(self.write_level(&state.level));
        if !state.smoothed.is_empty() {
            let values = self
                .smoothed()
                .zip(&state.smoothed)
                .map(|((_, own, _), value)| (own.name.clone(), Value::Number(*value)))
                .collect();
            pairs.push(("smoothed", Value::Pairs(values)));
        }
        Ok(object(pairs).json(false))
    }

    /// Read back a state; a state of another graph is refused.
    pub fn decode(&self, state: &str) -> Result<GraphState, PoseError> {
        let value: Value = serde_json::from_str(state)
            .map_err(|_| PoseError("pose-graph: state: not JSON".to_owned()))?;
        need(
            matches!(value, Value::Pairs(_)),
            "state",
            "expected a graph state",
        )?;
        need(
            value.get("graph").and_then(Value::text) == Some(&self.signature),
            "state.graph",
            "this state belongs to another graph",
        )?;
        let tick = whole(value.get("tick"), 0, MAX_TICK);
        need(tick.is_some(), "state.tick", "expected a tick")?;
        let tick = tick.unwrap_or_default();
        let (level, smoothed) = self.read_level(Some(&value), "state", tick, tick, 0)?;
        Ok(GraphState {
            graph: self.signature.clone(),
            tick,
            level,
            smoothed,
        })
    }

    fn read_level(
        &self,
        value: Option<&Value>,
        path: &str,
        now: u32,
        latest: u32,
        depth: usize,
    ) -> Result<(Level, Vec<f64>), PoseError> {
        let field = |key: &str| value.and_then(|value| value.get(key));
        let state = field("state")
            .and_then(Value::text)
            .and_then(|name| self.states.iter().position(|state| state.name == name));
        let matched = state.is_some_and(|state| self.states[state].sync);
        let own: Vec<_> = if depth == 0 {
            self.smoothed().collect()
        } else {
            Vec::new()
        };
        let mut allowed = vec!["state", "since", "fade"];
        if depth == 0 {
            allowed.extend(["graph", "tick"]);
        }
        if matched {
            allowed.push("phase");
        }
        if !own.is_empty() {
            allowed.push("smoothed");
        }
        only(value, &allowed, path)?;
        need(
            state.is_some(),
            format_args!("{path}.state"),
            "unknown state",
        )?;
        let since = whole(field("since"), 0, latest);
        need(
            since.is_some(),
            format_args!("{path}.since"),
            "a state begins at or before what follows it",
        )?;
        let since = since.unwrap_or_default();
        let phase = number(field("phase"), 0.0, 1.0).filter(|phase| *phase < 1.0);
        need(
            !matched || phase.is_some(),
            format_args!("{path}.phase"),
            "expected a part of a cycle, 0 to 1",
        )?;
        let mut smoothed = Vec::with_capacity(own.len());
        if !own.is_empty() {
            let names: Vec<_> = own.iter().map(|(_, own, _)| own.name.as_str()).collect();
            only(field("smoothed"), &names, &format!("{path}.smoothed"))?;
            for (_, own, _) in own {
                let kept = field("smoothed").and_then(|values| values.get(&own.name));
                let kept = number(kept, own.min, own.max);
                need(
                    kept.is_some(),
                    format_args!("{path}.smoothed.{}", own.name),
                    "expected a value within its range",
                )?;
                smoothed.push(kept.unwrap_or_default());
            }
        }
        let fade = match value.and_then(|value| given(value, "fade")) {
            None => None,
            Some(fade) => Some(self.read_fade(fade, path, now, since, depth)?),
        };
        let level = Level {
            state: state.unwrap_or_default(),
            since,
            phase: phase.filter(|_| matched),
            fade,
        };
        Ok((level, smoothed))
    }

    fn read_fade(
        &self,
        fade: &Value,
        path: &str,
        now: u32,
        since: u32,
        depth: usize,
    ) -> Result<Fade, PoseError> {
        let at = format!("{path}.fade");
        need(
            depth < MAX_FADE_DEPTH,
            &at,
            format_args!("more than {MAX_FADE_DEPTH} nested transitions"),
        )?;
        let frozen = fade.get("frozen");
        let source = if frozen.is_some() { "frozen" } else { "from" };
        only(Some(fade), &["ticks", "ease", source], &at)?;
        let ticks = whole(fade.get("ticks"), 1, MAX_FADE_TICKS);
        let ease = Ease::read(fade.get("ease"));
        need(ticks.is_some() && ease.is_some(), &at, "invalid fade")?;
        let ticks = ticks.unwrap_or_default();
        need(
            now < since + ticks,
            &at,
            "a fade that has ended is not kept",
        )?;
        let source = match frozen {
            None => {
                let at = format!("{at}.from");
                let under = self.read_level(fade.get("from"), &at, now, since, depth + 1)?;
                Source::Going(Box::new(under.0))
            }
            Some(frozen) => {
                let at = format!("{at}.frozen");
                only(Some(frozen), &["pose", "morphs"], &at)?;
                let pose = read_pose(frozen.get("pose"), &format!("{at}.pose"), &self.rig)?;
                need(
                    self.layout.is_shape_of(&pose),
                    format_args!("{at}.pose"),
                    "expected the bones and channels of the graph",
                )?;
                let morphs = read_morphs(frozen.get("morphs"), &format!("{at}.morphs"))?;
                for (name, _) in &morphs {
                    need(
                        self.layout.morphs.contains(name),
                        format_args!("{at}.morphs.{name}"),
                        "no clip of the graph weighs it",
                    )?;
                }
                // In the order of the graph, whatever the order they were written in.
                let row = self.layout.row(&pose, &morphs);
                let own = |name: &str| morphs.iter().any(|(kept, _)| kept == name);
                Source::Frozen(self.layout.pose(&row), self.layout.weights(&row, own))
            }
        };
        Ok(Fade {
            ticks,
            ease: ease.unwrap_or(Ease::Linear),
            source,
        })
    }
}
