//! The canvas of a lattice: one program, three buffers, and the last frame, kept for when the context is lost.
use super::Eye;
use leptos::prelude::*;
use send_wrapper::SendWrapper;
use std::{cell::RefCell, rc::Rc};
use this_3d_lattice::Surface;
use wasm_bindgen::{JsCast, closure::Closure};
use web_sys::{
    Event, HtmlCanvasElement, WebGl2RenderingContext as Gl, WebGlBuffer, WebGlContextAttributes,
    WebGlProgram, WebGlUniformLocation, WebGlVertexArrayObject,
};

const VERTEX: &str = "#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat4 clip;
out vec3 turned;
void main() {
    turned = normal;
    gl_Position = clip * vec4(position, 1.0);
}";
// A sky above, a ground below, and a sun.
const FRAGMENT: &str = "#version 300 es
precision highp float;
in vec3 turned;
uniform vec3 color;
out vec4 pixel;
void main() {
    vec3 n = normalize(turned);
    float light = 0.42 + 0.18 * n.y + 0.6 * max(dot(n, vec3(0.424, 0.566, 0.707)), 0.0);
    pixel = vec4(pow(pow(color, vec3(2.2)) * light, vec3(1.0 / 2.2)), 1.0);
}";

pub(super) struct Asked {
    pub surface: Signal<Surface>,
    pub eye: Signal<Eye>,
    pub width: Signal<u32>,
    pub height: Signal<u32>,
    pub color: Signal<[f32; 3]>,
}

/// What a frame is made of.
#[derive(Clone, Default)]
struct Frame {
    surface: Surface,
    clip: [f32; 16],
    color: [f32; 3],
    size: (u32, u32),
}

struct Program {
    gl: Gl,
    handle: WebGlProgram,
    vao: WebGlVertexArrayObject,
    vertices: [WebGlBuffer; 2],
    indices: WebGlBuffer,
    clip: WebGlUniformLocation,
    color: WebGlUniformLocation,
    /// How many numbers and how many indices the buffers hold.
    held: (usize, usize),
}

impl Program {
    fn new(gl: &Gl) -> Result<Program, String> {
        let handle = gl.create_program().ok_or("Programme WebGL indisponible.")?;
        for (kind, source) in [(Gl::VERTEX_SHADER, VERTEX), (Gl::FRAGMENT_SHADER, FRAGMENT)] {
            let shader = gl.create_shader(kind).ok_or("Shader WebGL indisponible.")?;
            gl.shader_source(&shader, source);
            gl.compile_shader(&shader);
            gl.attach_shader(&handle, &shader);
            // It goes with the program.
            gl.delete_shader(Some(&shader));
        }
        gl.link_program(&handle);
        let linked = gl.get_program_parameter(&handle, Gl::LINK_STATUS);
        let found = |name| gl.get_uniform_location(&handle, name);
        let (Some(true), Some(clip), Some(color)) =
            (linked.as_bool(), found("clip"), found("color"))
        else {
            let log = gl.get_program_info_log(&handle).unwrap_or_default();
            gl.delete_program(Some(&handle));
            return Err(format!("Échec de liaison WebGL. {log}"));
        };
        let buffer = || gl.create_buffer().ok_or("Tampon WebGL indisponible.");
        let vao = gl
            .create_vertex_array()
            .ok_or("Tableau WebGL indisponible.")?;
        let (vertices, indices) = ([buffer()?, buffer()?], buffer()?);
        gl.bind_vertex_array(Some(&vao));
        for (at, vertices) in (0..).zip(&vertices) {
            gl.bind_buffer(Gl::ARRAY_BUFFER, Some(vertices));
            gl.enable_vertex_attrib_array(at);
            gl.vertex_attrib_pointer_with_i32(at, 3, Gl::FLOAT, false, 0, 0);
        }
        gl.bind_buffer(Gl::ELEMENT_ARRAY_BUFFER, Some(&indices));
        gl.use_program(Some(&handle));
        gl.enable(Gl::DEPTH_TEST);
        gl.enable(Gl::CULL_FACE);
        gl.clear_color(0., 0., 0., 0.);
        Ok(Program {
            gl: gl.clone(),
            handle,
            vao,
            vertices,
            indices,
            clip,
            color,
            held: (0, 0),
        })
    }

    #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
    fn draw(&mut self, frame: &Frame, others: bool) {
        let gl = &self.gl;
        let Surface {
            positions,
            normals,
            indices,
            ..
        } = &frame.surface;
        for (buffer, list) in self.vertices.iter().zip([positions, normals]) {
            let list = js_sys::Float32Array::from(list.as_slice());
            gl.bind_buffer(Gl::ARRAY_BUFFER, Some(buffer));
            if self.held.0 == positions.len() {
                gl.buffer_sub_data_with_i32_and_array_buffer_view(Gl::ARRAY_BUFFER, 0, &list);
            } else {
                gl.buffer_data_with_array_buffer_view(Gl::ARRAY_BUFFER, &list, Gl::DYNAMIC_DRAW);
            }
        }
        if others || self.held.1 != indices.len() {
            let list = js_sys::Uint32Array::from(indices.as_slice());
            gl.buffer_data_with_array_buffer_view(
                Gl::ELEMENT_ARRAY_BUFFER,
                &list,
                Gl::DYNAMIC_DRAW,
            );
        }
        self.held = (positions.len(), indices.len());
        gl.viewport(0, 0, frame.size.0 as i32, frame.size.1 as i32);
        gl.clear(Gl::COLOR_BUFFER_BIT | Gl::DEPTH_BUFFER_BIT);
        gl.uniform_matrix4fv_with_f32_array(Some(&self.clip), false, &frame.clip);
        let [r, g, b] = frame.color;
        gl.uniform3f(Some(&self.color), r, g, b);
        gl.draw_elements_with_i32(Gl::TRIANGLES, indices.len() as i32, Gl::UNSIGNED_INT, 0);
    }
}
impl Drop for Program {
    fn drop(&mut self) {
        if self.gl.is_context_lost() {
            return;
        }
        self.gl.delete_vertex_array(Some(&self.vao));
        for buffer in self.vertices.iter().chain([&self.indices]) {
            self.gl.delete_buffer(Some(buffer));
        }
        self.gl.delete_program(Some(&self.handle));
    }
}

struct State {
    gl: Gl,
    program: Option<Program>,
    last: Frame,
}
impl State {
    /// Draw the last frame; `others` when its triangles are not those that the buffers hold.
    fn draw(&mut self, others: bool) -> Result<(), String> {
        // While the context is lost the frame waits: it is drawn when there is one again.
        if self.gl.is_context_lost() {
            self.program = None;
            return Ok(());
        }
        let fresh = self.program.is_none();
        if fresh {
            self.program = Some(Program::new(&self.gl)?);
        }
        if let Some(program) = &mut self.program {
            program.draw(&self.last, others || fresh);
        }
        Ok(())
    }
}

type Listener = Closure<dyn Fn(Event)>;
struct View {
    canvas: HtmlCanvasElement,
    state: Rc<RefCell<State>>,
    listeners: [(&'static str, Listener); 2],
}
impl View {
    fn new(
        canvas: &HtmlCanvasElement,
        smooth: bool,
        status: RwSignal<Option<String>>,
    ) -> Result<View, String> {
        let options = WebGlContextAttributes::new();
        options.set_antialias(smooth);
        options.set_preserve_drawing_buffer(true);
        let gl = canvas
            .get_context_with_context_options("webgl2", &options)
            .ok()
            .flatten()
            .and_then(|context| context.dyn_into::<Gl>().ok())
            .ok_or("WebGL 2 indisponible.")?;
        let state = Rc::new(RefCell::new(State {
            gl,
            program: None,
            last: Frame::default(),
        }));
        let (lost, restored) = (state.clone(), state.clone());
        let listeners: [(&'static str, Listener); 2] = [
            (
                "webglcontextlost",
                Closure::new(move |event: Event| {
                    event.prevent_default();
                    lost.borrow_mut().program = None;
                }),
            ),
            (
                "webglcontextrestored",
                Closure::new(move |_: Event| {
                    let result = restored.borrow_mut().draw(true);
                    status.try_set(result.err());
                }),
            ),
        ];
        let view = View {
            canvas: canvas.clone(),
            state,
            listeners,
        };
        for (name, listener) in &view.listeners {
            canvas
                .add_event_listener_with_callback(name, listener.as_ref().unchecked_ref())
                .map_err(|_| "Impossible de suivre le contexte WebGL.")?;
        }
        Ok(view)
    }
}
impl Drop for View {
    fn drop(&mut self) {
        for (name, listener) in &self.listeners {
            let _ = self
                .canvas
                .remove_event_listener_with_callback(name, listener.as_ref().unchecked_ref());
        }
    }
}

pub(super) fn bind(
    canvas: NodeRef<leptos::html::Canvas>,
    status: RwSignal<Option<String>>,
    asked: Asked,
    smooth: bool,
) {
    let kept = Rc::new(RefCell::new(None::<View>));
    let lease = SendWrapper::new(kept.clone());
    on_cleanup(move || drop(lease.take().take()));

    // All that is written in one go is read together, and drawn once.
    Effect::new(move |_| {
        let Some(canvas) = canvas.get() else {
            kept.take();
            return;
        };
        let (width, height) = (asked.width.get(), asked.height.get());
        let result = if (1..=4096).contains(&width) && (1..=4096).contains(&height) {
            let mut view = kept.borrow_mut();
            if view.is_none() {
                match View::new(&canvas, smooth, status) {
                    Ok(made) => *view = Some(made),
                    Err(error) => {
                        status.set(Some(error));
                        return;
                    }
                }
            }
            view.as_ref().map_or(Ok(()), |view| {
                let mut state = view.state.borrow_mut();
                // To set either clears the canvas.
                if canvas.width() != width {
                    canvas.set_width(width);
                }
                if canvas.height() != height {
                    canvas.set_height(height);
                }
                let aspect = f64::from(width) / f64::from(height);
                state.last.clip = asked.eye.get().clip(aspect);
                state.last.color = asked.color.get();
                state.last.size = (width, height);
                let others = asked.surface.with(|surface| {
                    let others = state.last.surface.indices != surface.indices;
                    state.last.surface.clone_from(surface);
                    others
                });
                state.draw(others)
            })
        } else {
            Err("Dimensions de la vue hors limites.".into())
        };
        if status.with_untracked(|told| *told != result.clone().err()) {
            status.set(result.err());
        }
    });
}
