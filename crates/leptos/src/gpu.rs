//! Dedicated WebGL 2 canvas. The Rust host and a page (`web/src/optics-gpu.js`)
//! draw with the same shaders, on the same numbers. No scene pixels are read
//! back or uploaded here.
use js_sys::Float32Array;
use std::{cell::RefCell, collections::BTreeMap, rc::Rc};
use this_3d_optics::PreparedStaticAssets;
use this_3d_optics::gpu::{Around, GpuScene, Pass, Places, Texture, Uniform};
use wasm_bindgen::{JsCast, closure::Closure};
use web_sys::{
    Event, HtmlCanvasElement, WebGl2RenderingContext as Gl, WebGlContextAttributes,
    WebGlFramebuffer, WebGlProgram, WebGlTexture, WebGlUniformLocation,
};

const VERTEX: &str = "#version 300 es
void main() {
    float x = gl_VertexID == 1 ? 3.0 : -1.0;
    float y = gl_VertexID == 2 ? 3.0 : -1.0;
    gl_Position = vec4(x, y, 0.0, 1.0);
}";
/// Where the light of the sky is looked up; the samplers of a scene are on the first units.
const SKY: u32 = 7;

struct Program {
    gl: Gl,
    handle: WebGlProgram,
    // Nothing for a number that the compiler found no use for in this scene.
    places: BTreeMap<&'static str, Option<WebGlUniformLocation>>,
}

impl Program {
    fn new(gl: &Gl, fragment: &str) -> Result<Self, String> {
        let program = Self {
            gl: gl.clone(),
            handle: gl.create_program().ok_or("Programme WebGL indisponible.")?,
            places: BTreeMap::new(),
        };
        program.attach(Gl::VERTEX_SHADER, VERTEX)?;
        program.attach(Gl::FRAGMENT_SHADER, &format!("#version 300 es\n{fragment}"))?;
        gl.link_program(&program.handle);
        if gl
            .get_program_parameter(&program.handle, Gl::LINK_STATUS)
            .as_bool()
            != Some(true)
        {
            return Err(format!(
                "Échec de liaison WebGL. {}",
                gl.get_program_info_log(&program.handle).unwrap_or_default()
            ));
        }
        gl.use_program(Some(&program.handle));
        Ok(program)
    }

    fn attach(&self, kind: u32, source: &str) -> Result<(), String> {
        let gl = &self.gl;
        let shader = gl.create_shader(kind).ok_or("Shader WebGL indisponible.")?;
        gl.shader_source(&shader, source);
        gl.compile_shader(&shader);
        if gl
            .get_shader_parameter(&shader, Gl::COMPILE_STATUS)
            .as_bool()
            != Some(true)
        {
            let log = gl.get_shader_info_log(&shader).unwrap_or_default();
            gl.delete_shader(Some(&shader));
            return Err(format!("Échec de compilation WebGL. {log}"));
        }
        gl.attach_shader(&self.handle, &shader);
        // GL retains the attached shader until its owning program is deleted,
        // including on failure to compile the other shader or link the program.
        gl.delete_shader(Some(&shader));
        Ok(())
    }

    fn tell(&mut self, name: &'static str, value: Uniform<'_>) {
        let gl = &self.gl;
        let place = self
            .places
            .entry(name)
            .or_insert_with(|| gl.get_uniform_location(&self.handle, name));
        let place = place.as_ref();
        match value {
            Uniform::Int(v) => gl.uniform1i(place, v),
            Uniform::Ints(v) if v.len() == 3 => gl.uniform3iv_with_i32_array(place, v),
            Uniform::Ints(v) => gl.uniform4iv_with_i32_array(place, v),
            Uniform::Words(v) => gl.uniform4uiv_with_u32_array(place, v),
            Uniform::Float(v) => gl.uniform1f(place, v),
            Uniform::Vec2([x, y]) => gl.uniform2f(place, x, y),
            Uniform::Vec3([x, y, z]) => gl.uniform3f(place, x, y, z),
            Uniform::Vec4([x, y, z, w]) => gl.uniform4f(place, x, y, z, w),
        }
    }
}

impl Drop for Program {
    fn drop(&mut self) {
        if !self.gl.is_context_lost() {
            self.gl.use_program(None);
            self.gl.delete_program(Some(&self.handle));
        }
    }
}

/// A texture that goes with what holds it.
struct Held {
    gl: Gl,
    handle: WebGlTexture,
    // What it holds. Often only one of them changes while dragging a lens or editing a surface.
    numbers: Vec<f32>,
    numbers_layout: Option<(u32, u32)>,
    bytes: Vec<u8>,
    layers_layout: Option<(u32, u32)>,
}
impl Held {
    fn new(gl: &Gl) -> Result<Self, String> {
        Ok(Self {
            gl: gl.clone(),
            handle: gl.create_texture().ok_or("Texture WebGL indisponible.")?,
            numbers: Vec::new(),
            numbers_layout: None,
            bytes: Vec::new(),
            layers_layout: None,
        })
    }

    /// Hold that on a unit: nothing is sent again that is there already.
    fn hold(&mut self, unit: u32, texture: Texture<'_>) -> Result<(), String> {
        let gl = &self.gl;
        let target = match texture {
            Texture::Numbers { .. } => Gl::TEXTURE_2D,
            Texture::Layers { .. } => Gl::TEXTURE_2D_ARRAY,
        };
        gl.active_texture(Gl::TEXTURE0 + unit);
        gl.bind_texture(target, Some(&self.handle));
        for (name, value) in [
            (Gl::TEXTURE_MIN_FILTER, Gl::NEAREST),
            (Gl::TEXTURE_MAG_FILTER, Gl::NEAREST),
            (Gl::TEXTURE_WRAP_S, Gl::CLAMP_TO_EDGE),
            (Gl::TEXTURE_WRAP_T, Gl::CLAMP_TO_EDGE),
        ] {
            gl.tex_parameteri(target, name, value as i32);
        }
        match texture {
            Texture::Numbers {
                width,
                height,
                data,
            } if self.numbers != data || self.numbers_layout != Some((width, height)) => {
                let max = gl
                    .get_parameter(Gl::MAX_TEXTURE_SIZE)
                    .ok()
                    .and_then(|v| v.as_f64())
                    .ok_or("Limite WebGL indisponible.")?;
                if f64::from(width) > max
                    || f64::from(height) > max
                    || u64::from(width) * u64::from(height) * 4 != data.len() as u64
                {
                    return Err(
                        "Dimensions de texture de nombres non prises en charge par WebGL.".into(),
                    );
                }
                gl.tex_image_2d_with_i32_and_i32_and_i32_and_format_and_type_and_opt_array_buffer_view(
                    target,
                    0,
                    Gl::RGBA32F as i32,
                    width as i32,
                    height as i32,
                    0,
                    Gl::RGBA,
                    Gl::FLOAT,
                    Some(&Float32Array::from(data)),
                )
                .map_err(|_| "Texture de nombres refusée par WebGL.")?;
                if gl.get_error() != Gl::NO_ERROR {
                    return Err("Téléversement de texture de nombres refusé par WebGL.".into());
                }
                self.numbers.clear();
                self.numbers.extend_from_slice(data);
                self.numbers_layout = Some((width, height));
            }
            Texture::Layers { side, count, data }
                if self.bytes != data || self.layers_layout != Some((side, count)) =>
            {
                let max = |kind| {
                    gl.get_parameter(kind)
                        .ok()
                        .and_then(|v| v.as_f64())
                        .ok_or("Limite WebGL indisponible.")
                };
                if f64::from(side) > max(Gl::MAX_TEXTURE_SIZE)?
                    || f64::from(count) > max(Gl::MAX_ARRAY_TEXTURE_LAYERS)?
                {
                    return Err(
                        "Dimensions de texture en couches non prises en charge par WebGL.".into(),
                    );
                }
                if u64::from(side) * u64::from(side) * u64::from(count) * 4 != data.len() as u64 {
                    return Err("Taille de texture en couches incohérente.".into());
                }
                gl.tex_image_3d_with_opt_u8_array(
                    target,
                    0,
                    Gl::RGBA8 as i32,
                    side as i32,
                    side as i32,
                    count as i32,
                    0,
                    Gl::RGBA,
                    Gl::UNSIGNED_BYTE,
                    Some(data),
                )
                .map_err(|_| "Texture en couches refusée par WebGL.")?;
                if gl.get_error() != Gl::NO_ERROR {
                    return Err("Téléversement de texture en couches refusé par WebGL.".into());
                }
                self.bytes.clear();
                self.bytes.extend_from_slice(data);
                self.layers_layout = Some((side, count));
            }
            _ => {}
        }
        Ok(())
    }
}
impl Drop for Held {
    fn drop(&mut self) {
        if !self.gl.is_context_lost() {
            self.gl.delete_texture(Some(&self.handle));
        }
    }
}

/// Where the light of a sky is drawn.
struct Target(Gl, WebGlFramebuffer);
impl Drop for Target {
    fn drop(&mut self) {
        self.0.bind_framebuffer(Gl::FRAMEBUFFER, None);
        self.0.delete_framebuffer(Some(&self.1));
    }
}

/// Whether a target may hold light here, four numbers of half precision a texel.
fn holds_light(gl: &Gl) -> Result<(), String> {
    let has = |name| gl.get_extension(name).ok().flatten().is_some();
    if !has("EXT_color_buffer_float") && !has("EXT_color_buffer_half_float") {
        return Err("WebGL ne sait pas dessiner de lumière dans une cible ici.".into());
    }
    Ok(())
}
/// The light of a sky from all around: a cube, a level for each degree of roughness.
fn light(gl: &Gl, around: &Around<'_>) -> Result<Held, String> {
    holds_light(gl)?;
    let cube = |levels: u32| -> Result<Held, String> {
        let held = Held::new(gl)?;
        gl.bind_texture(Gl::TEXTURE_CUBE_MAP, Some(&held.handle));
        let wide = Around::WIDE as i32;
        gl.tex_storage_2d(Gl::TEXTURE_CUBE_MAP, levels as i32, Gl::RGBA16F, wide, wide);
        for (name, value) in [
            (Gl::TEXTURE_MIN_FILTER, Gl::LINEAR_MIPMAP_LINEAR),
            (Gl::TEXTURE_MAG_FILTER, Gl::LINEAR),
        ] {
            gl.tex_parameteri(Gl::TEXTURE_CUBE_MAP, name, value as i32);
        }
        Ok(held)
    };
    gl.active_texture(Gl::TEXTURE0 + SKY);
    let source = cube(Around::WIDE.ilog2() + 1)?;
    let maps = cube(Around::LAST + 1)?;
    let mut program = Program::new(gl, &around.fragment_shader())?;
    around.uniforms(|name, value| program.tell(name, value));
    program.tell("mpSource", Uniform::Int(SKY as i32));
    let target = Target(
        gl.clone(),
        gl.create_framebuffer()
            .ok_or("Cible de rendu WebGL indisponible.")?,
    );
    gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&target.1));
    gl.disable(Gl::SCISSOR_TEST);
    let mut draw = |cube: &Held, level: i32, on: u32| {
        let side = Around::WIDE >> on;
        gl.viewport(0, 0, side as i32, side as i32);
        program.tell("mpLevel", Uniform::Int(level));
        program.tell("mpSide", Uniform::Float(side as f32));
        for face in 0..6 {
            gl.framebuffer_texture_2d(
                Gl::FRAMEBUFFER,
                Gl::COLOR_ATTACHMENT0,
                Gl::TEXTURE_CUBE_MAP_POSITIVE_X + face,
                Some(&cube.handle),
                on as i32,
            );
            program.tell("mpFace", Uniform::Int(face as i32));
            gl.draw_arrays(Gl::TRIANGLES, 0, 3);
        }
    };
    // What is drawn is not looked up meanwhile.
    gl.bind_texture(Gl::TEXTURE_CUBE_MAP, None);
    draw(&source, -1, 0);
    gl.bind_texture(Gl::TEXTURE_CUBE_MAP, Some(&source.handle));
    gl.generate_mipmap(Gl::TEXTURE_CUBE_MAP);
    for level in 0..=Around::LAST {
        draw(&maps, level as i32, level);
    }
    Ok(maps)
}

/// A picture before its finishes, and what each pass of these leaves to the next.
struct Finisher {
    gl: Gl,
    target: Target,
    programs: BTreeMap<&'static str, Program>,
    held: BTreeMap<String, (Held, [u32; 2])>,
}
impl Finisher {
    fn new(gl: &Gl) -> Result<Self, String> {
        holds_light(gl)?;
        let frame = gl
            .create_framebuffer()
            .ok_or("Cible de rendu WebGL indisponible.")?;
        Ok(Self {
            gl: gl.clone(),
            target: Target(gl.clone(), frame),
            programs: BTreeMap::new(),
            held: BTreeMap::new(),
        })
    }

    /// A texture of that name and size, new if there is none yet.
    fn texture(&mut self, name: &str, size: [u32; 2]) -> Result<WebGlTexture, String> {
        if self.held.get(name).is_none_or(|(_, held)| *held != size) {
            let gl = &self.gl;
            let new = Held::new(gl)?;
            gl.bind_texture(Gl::TEXTURE_2D, Some(&new.handle));
            let (format, filter) = if name == "deep" {
                (Gl::DEPTH_COMPONENT32F, Gl::NEAREST)
            } else {
                (Gl::RGBA16F, Gl::LINEAR)
            };
            let [width, height] = size.map(|side| side as i32);
            gl.tex_storage_2d(Gl::TEXTURE_2D, 1, format, width, height);
            for (side, value) in [
                (Gl::TEXTURE_MIN_FILTER, filter),
                (Gl::TEXTURE_MAG_FILTER, filter),
                (Gl::TEXTURE_WRAP_S, Gl::CLAMP_TO_EDGE),
                (Gl::TEXTURE_WRAP_T, Gl::CLAMP_TO_EDGE),
            ] {
                gl.tex_parameteri(Gl::TEXTURE_2D, side, value as i32);
            }
            self.held.insert(name.to_owned(), (new, size));
        }
        Ok(self.held[name].0.handle.clone())
    }

    fn onto(&self, light: &WebGlTexture, deep: Option<&WebGlTexture>) {
        for (place, texture) in [
            (Gl::COLOR_ATTACHMENT0, Some(light)),
            (Gl::DEPTH_ATTACHMENT, deep),
        ] {
            self.gl
                .framebuffer_texture_2d(Gl::FRAMEBUFFER, place, Gl::TEXTURE_2D, texture, 0);
        }
    }

    /// What is drawn next is the picture.
    fn begin(&mut self, size: [u32; 2]) -> Result<(), String> {
        self.gl.active_texture(Gl::TEXTURE0);
        let (light, deep) = (self.texture("light", size)?, self.texture("deep", size)?);
        self.gl
            .bind_framebuffer(Gl::FRAMEBUFFER, Some(&self.target.1));
        self.onto(&light, Some(&deep));
        self.gl.enable(Gl::DEPTH_TEST);
        self.gl.depth_func(Gl::ALWAYS);
        self.gl.depth_mask(true);
        Ok(())
    }

    /// From there to the canvas.
    fn run(&mut self, passes: &[Pass]) -> Result<(), String> {
        let gl = self.gl.clone();
        gl.disable(Gl::DEPTH_TEST);
        gl.disable(Gl::SCISSOR_TEST);
        for pass in passes {
            gl.active_texture(Gl::TEXTURE0);
            let from = pass
                .reads
                .iter()
                .map(|(sampler, from)| {
                    // What an earlier pass left, or nothing yet of the picture before.
                    let size = self.held.get(from).map_or(pass.size, |held| held.1);
                    Ok((*sampler, self.texture(from, size)?))
                })
                .collect::<Result<Vec<_>, String>>()?;
            let into = match &pass.writes {
                Some(name) => Some(self.texture(name, pass.size)?),
                None => None,
            };
            if !self.programs.contains_key(pass.program) {
                let program = Program::new(&gl, &pass.fragment_shader())?;
                self.programs.insert(pass.program, program);
            }
            let program = self.programs.get_mut(pass.program).expect("just made");
            gl.use_program(Some(&program.handle));
            for (unit, (sampler, texture)) in from.iter().enumerate() {
                gl.active_texture(Gl::TEXTURE0 + unit as u32);
                gl.bind_texture(Gl::TEXTURE_2D, Some(texture));
                program.tell(sampler, Uniform::Int(unit as i32));
            }
            for (name, value) in &pass.told {
                program.tell(name, value.uniform());
            }
            let frame = into.as_ref().map(|_| &self.target.1);
            gl.bind_framebuffer(Gl::FRAMEBUFFER, frame);
            if let Some(texture) = &into {
                self.onto(texture, None);
            }
            gl.viewport(0, 0, pass.size[0] as i32, pass.size[1] as i32);
            gl.draw_arrays(Gl::TRIANGLES, 0, 3);
        }
        // What there is now is what there was, for the next picture.
        if let Some(trail) = self.held.remove("trail") {
            if let Some(was) = self.held.remove("was") {
                self.held.insert("trail".to_owned(), was);
            }
            self.held.insert("was".to_owned(), trail);
        } else {
            self.held.remove("was");
        }
        gl.bind_framebuffer(Gl::FRAMEBUFFER, None);
        Ok(())
    }
}

/// Everything that a context holds for a scene.
struct Drawing {
    gl: Gl,
    program: Program,
    held: BTreeMap<&'static str, Held>,
    sky: Option<Held>,
    finisher: Option<Finisher>,
}
impl Drawing {
    fn new(gl: &Gl, scene: &GpuScene) -> Result<Self, String> {
        gl.disable(Gl::DITHER);
        Ok(Self {
            gl: gl.clone(),
            program: Program::new(gl, &scene.fragment_shader())?,
            held: BTreeMap::new(),
            sky: None,
            finisher: None,
        })
    }

    /// `time` is the moment that the picture is of, in seconds, and that of the one before.
    fn draw(
        &mut self,
        scene: &GpuScene,
        previous: Option<&GpuScene>,
        size: (u32, u32),
        time: [f64; 2],
    ) -> Result<(), String> {
        let (width, height) = (size.0 as i32, size.1 as i32);
        if self.gl.drawing_buffer_width() != width || self.gl.drawing_buffer_height() != height {
            return Err("Dimensions du tampon WebGL incompatibles.".into());
        }
        if scene.uses_bitmap_frames() {
            let precision = self
                .gl
                .get_shader_precision_format(Gl::FRAGMENT_SHADER, Gl::HIGH_FLOAT)
                .ok_or("Précision WebGL indisponible pour les repères bitmap.")?;
            if precision.precision() < 23
                || precision.range_min() < 126
                || precision.range_max() < 127
            {
                return Err("Précision highp 32 bits requise pour les repères bitmap.".into());
            }
        }
        let regions = scene.regions(previous);
        if regions.is_empty() && !(scene.finished() && time[0] != time[1]) {
            return Ok(());
        }
        let around = scene.around();
        match &around {
            Some(around) if self.sky.is_none() || !previous.is_some_and(|p| around.alike(p)) => {
                self.sky = Some(light(&self.gl, around)?);
            }
            Some(_) => {}
            None => self.sky = None,
        }
        self.gl.use_program(Some(&self.program.handle));
        let (gl, program, held) = (&self.gl, &mut self.program, &mut self.held);
        let mut result: Result<(), String> = Ok(());
        let mut unit = 0;
        scene.textures(|name, texture| {
            if result.is_err() {
                return;
            }
            result = (|| {
                if !held.contains_key(name) {
                    held.insert(name, Held::new(gl)?);
                }
                let texel = held.get_mut(name).expect("just held");
                texel.hold(unit, texture)?;
                program.tell(name, Uniform::Int(unit as i32));
                Ok(())
            })();
            unit += 1;
        });
        result?;
        if let Some(sky) = &self.sky {
            gl.active_texture(Gl::TEXTURE0 + SKY);
            gl.bind_texture(Gl::TEXTURE_CUBE_MAP, Some(&sky.handle));
            program.tell("raSky", Uniform::Int(SKY as i32));
        }
        scene.uniforms(|name, value| program.tell(name, value));
        gl.viewport(0, 0, width, height);
        if scene.finished() {
            if self.finisher.is_none() {
                self.finisher = Some(Finisher::new(gl)?);
            }
            let finisher = self.finisher.as_mut().expect("just made");
            finisher.begin([size.0, size.1])?;
            // Its own textures were made on the first unit, where the numbers of the scene are.
            let first = held.get("raData").map(|numbers| &numbers.handle);
            gl.active_texture(Gl::TEXTURE0);
            gl.bind_texture(Gl::TEXTURE_2D, first);
            gl.disable(Gl::SCISSOR_TEST);
            gl.draw_arrays(Gl::TRIANGLES, 0, 3);
            return finisher.run(&scene.finishes(time[0]));
        }
        gl.enable(Gl::SCISSOR_TEST);
        for [x, y, w, h] in regions {
            gl.scissor(x, y, w, h);
            gl.draw_arrays(Gl::TRIANGLES, 0, 3);
        }
        Ok(())
    }
}

type Restore = Rc<dyn Fn(Result<(), String>)>;

struct State {
    gl: Gl,
    drawing: Option<Drawing>,
    current: Option<GpuScene>,
    size: (u32, u32),
    time: f64,
    /// Where the nodes that leave a trail have been.
    places: Places,
    on_restore: Option<Restore>,
}

impl State {
    fn render(&mut self, scene: GpuScene, size: (u32, u32), time: f64) -> Result<(), String> {
        // While lost, queue only the last valid scene. A restored program must
        // upload all uniforms and repaint the entire canvas, even when idle.
        let prior = self.current.take();
        if !prior.as_ref().is_some_and(|old| old.alike(&scene)) {
            // Dropped before its successor becomes the current program.
            self.drawing = None;
        }
        let result = if self.gl.is_context_lost() {
            Ok(())
        } else if let Some(drawing) = &mut self.drawing {
            let prior = prior.as_ref().filter(|_| self.size == size);
            drawing.draw(&scene, prior, size, [time, self.time])
        } else {
            Drawing::new(&self.gl, &scene).and_then(|mut drawing| {
                drawing.draw(&scene, None, size, [time; 2])?;
                self.drawing = Some(drawing);
                Ok(())
            })
        };
        // Loss can also occur partway through compilation or a draw.
        if self.gl.is_context_lost() {
            self.drawing = None;
        } else {
            result?;
        }
        self.size = size;
        self.time = time;
        self.current = Some(scene);
        Ok(())
    }

    fn restore(&mut self) -> Result<(), String> {
        self.drawing = None;
        if let Some(scene) = self.current.take() {
            self.render(scene, self.size, self.time)?;
        }
        Ok(())
    }
}

pub(crate) struct GpuView {
    canvas: HtmlCanvasElement,
    state: Rc<RefCell<State>>,
    lost: Closure<dyn Fn(Event)>,
    restored: Closure<dyn Fn(Event)>,
}

impl GpuView {
    pub(crate) fn new(canvas: &HtmlCanvasElement) -> Result<Self, String> {
        let options = WebGlContextAttributes::new();
        options.set_alpha(false);
        options.set_antialias(false);
        options.set_depth(false);
        options.set_stencil(false);
        options.set_preserve_drawing_buffer(true);
        let gl = canvas
            .get_context_with_context_options("webgl2", &options)
            .map_err(|_| "Impossible de créer le contexte WebGL 2.")?
            .ok_or("WebGL 2 indisponible.")?
            .dyn_into::<Gl>()
            .map_err(|_| "Contexte WebGL 2 incompatible.")?;
        if gl
            .get_context_attributes()
            .and_then(|a| a.get_preserve_drawing_buffer())
            != Some(true)
        {
            return Err("Le rendu partiel requiert un tampon WebGL persistant.".into());
        }
        let state = Rc::new(RefCell::new(State {
            gl,
            drawing: None,
            current: None,
            size: (0, 0),
            time: 0.,
            places: Places::default(),
            on_restore: None,
        }));
        let lost_state = state.clone();
        let restore_state = state.clone();
        let view = Self {
            canvas: canvas.clone(),
            state,
            lost: Closure::new(move |event: Event| {
                event.prevent_default();
                // Forget locations and handles before a fresh context exists.
                lost_state.borrow_mut().drawing = None;
            }),
            restored: Closure::new(move |_: Event| {
                let (callback, result) = {
                    let mut state = restore_state.borrow_mut();
                    (state.on_restore.clone(), state.restore())
                };
                if let Some(callback) = callback {
                    callback(result);
                }
            }),
        };
        canvas
            .add_event_listener_with_callback(
                "webglcontextlost",
                view.lost.as_ref().unchecked_ref(),
            )
            .map_err(|_| "Impossible de détecter la perte du contexte WebGL.")?;
        canvas
            .add_event_listener_with_callback(
                "webglcontextrestored",
                view.restored.as_ref().unchecked_ref(),
            )
            .map_err(|_| "Impossible de détecter la restauration WebGL.")?;
        Ok(view)
    }

    pub(crate) fn on_restore(&mut self, f: impl Fn(Result<(), String>) + 'static) {
        self.state.borrow_mut().on_restore = Some(Rc::new(f));
    }

    pub(crate) fn render(
        &mut self,
        source: &str,
        (width, height, samples): (u32, u32, u32),
        time: f64,
        assets: &PreparedStaticAssets,
    ) -> Result<(), String> {
        let mut state = self.state.borrow_mut();
        let (places, assets) = (&mut state.places, Some(assets));
        let scene = GpuScene::with_assets(source, width, height, samples, time, places, assets)?;
        state.render(scene, (width, height), time)
    }
}

impl Drop for GpuView {
    fn drop(&mut self) {
        let _ = self.canvas.remove_event_listener_with_callback(
            "webglcontextlost",
            self.lost.as_ref().unchecked_ref(),
        );
        let _ = self.canvas.remove_event_listener_with_callback(
            "webglcontextrestored",
            self.restored.as_ref().unchecked_ref(),
        );
    }
}
