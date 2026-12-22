//! Dedicated WebGL 2 canvas. The Rust host and the Three host share the same
//! fragment shader. No scene pixels are read back or uploaded here.
use std::{cell::RefCell, collections::BTreeMap, rc::Rc};
use this_3d_optics::gpu::{GpuScene, Uniform, fragment_shader};
use wasm_bindgen::{JsCast, closure::Closure};
use web_sys::{
    Event, HtmlCanvasElement, WebGl2RenderingContext as Gl, WebGlContextAttributes, WebGlProgram,
    WebGlUniformLocation,
};

const VERTEX: &str = "#version 300 es
void main() {
    float x = gl_VertexID == 1 ? 3.0 : -1.0;
    float y = gl_VertexID == 2 ? 3.0 : -1.0;
    gl_Position = vec4(x, y, 0.0, 1.0);
}";

struct Binding {
    location: WebGlUniformLocation,
    // These are the large geometry, material and light tables. Often only
    // one changes while dragging a lens or editing a surface.
    last_table: Vec<f32>,
}

struct Program {
    gl: Gl,
    handle: WebGlProgram,
    // What the scene asked for when this was compiled.
    defines: &'static str,
    bindings: BTreeMap<&'static str, Binding>,
}

impl Program {
    fn new(gl: &Gl, defines: &'static str) -> Result<Self, String> {
        let program = Self {
            gl: gl.clone(),
            handle: gl.create_program().ok_or("Programme WebGL indisponible.")?,
            defines,
            bindings: BTreeMap::new(),
        };
        program.attach(Gl::VERTEX_SHADER, VERTEX)?;
        let fragment = format!("#version 300 es\n{defines}{}", fragment_shader());
        program.attach(Gl::FRAGMENT_SHADER, &fragment)?;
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
        gl.disable(Gl::DITHER);
        gl.enable(Gl::SCISSOR_TEST);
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

    fn upload(&mut self, name: &'static str, value: Uniform<'_>) -> Result<(), String> {
        use std::collections::btree_map::Entry;
        let gl = &self.gl;
        let binding = match self.bindings.entry(name) {
            Entry::Occupied(entry) => entry.into_mut(),
            Entry::Vacant(entry) => entry.insert(Binding {
                location: gl
                    .get_uniform_location(&self.handle, name)
                    .ok_or_else(|| format!("Paramètre WebGL introuvable. {name}"))?,
                last_table: Vec::new(),
            }),
        };
        let location = Some(&binding.location);
        match value {
            Uniform::Int(v) => gl.uniform1i(location, v),
            Uniform::Vec2([x, y]) => gl.uniform2f(location, x, y),
            Uniform::Vec3([x, y, z]) => gl.uniform3f(location, x, y, z),
            Uniform::Vec4(row) => {
                if binding.last_table != row {
                    gl.uniform4fv_with_f32_array(location, row);
                    binding.last_table.clear();
                    binding.last_table.extend_from_slice(row);
                }
            }
        }
        Ok(())
    }

    fn draw(
        &mut self,
        scene: &GpuScene,
        previous: Option<&GpuScene>,
        size: (u32, u32),
    ) -> Result<(), String> {
        let (width, height) = (size.0 as i32, size.1 as i32);
        if self.gl.drawing_buffer_width() != width || self.gl.drawing_buffer_height() != height {
            return Err("Dimensions du tampon WebGL incompatibles.".into());
        }
        let regions = scene.regions(previous);
        if regions.is_empty() {
            return Ok(());
        }
        let mut result = Ok(());
        scene.uniforms(|name, value| {
            if result.is_ok() {
                result = self.upload(name, value);
            }
        });
        result?;
        self.gl.viewport(0, 0, width, height);
        for [x, y, w, h] in regions {
            self.gl.scissor(x, y, w, h);
            self.gl.draw_arrays(Gl::TRIANGLES, 0, 3);
        }
        Ok(())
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

type Restore = Rc<dyn Fn(Result<(), String>)>;

struct State {
    gl: Gl,
    program: Option<Program>,
    current: Option<GpuScene>,
    size: (u32, u32),
    on_restore: Option<Restore>,
}

impl State {
    fn render(&mut self, scene: GpuScene, size: (u32, u32)) -> Result<(), String> {
        // While lost, queue only the last valid scene. A restored program must
        // upload all uniforms and repaint the entire canvas, even when idle.
        let defines = scene.defines();
        if self.program.as_ref().is_some_and(|p| p.defines != defines) {
            // Dropped before its successor becomes the current program.
            self.program = None;
        }
        let result = if self.gl.is_context_lost() {
            Ok(())
        } else if let Some(program) = &mut self.program {
            let prior = self.current.take();
            program.draw(&scene, prior.as_ref().filter(|_| self.size == size), size)
        } else {
            Program::new(&self.gl, defines).and_then(|mut program| {
                program.draw(&scene, None, size)?;
                self.program = Some(program);
                Ok(())
            })
        };
        // Loss can also occur partway through compilation or a draw.
        if self.gl.is_context_lost() {
            self.program = None;
        } else {
            result?;
        }
        self.size = size;
        self.current = Some(scene);
        Ok(())
    }

    fn restore(&mut self) -> Result<(), String> {
        self.program = None;
        if let Some(scene) = self.current.take() {
            self.render(scene, self.size)?;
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
            program: None,
            current: None,
            size: (0, 0),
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
                lost_state.borrow_mut().program = None;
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
        width: u32,
        height: u32,
        samples: u32,
    ) -> Result<(), String> {
        let scene = GpuScene::parse(source, width, height, samples)?;
        self.state.borrow_mut().render(scene, (width, height))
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
