//! Comparison-only Rust/WebGL consumer: no terrain generation or LOD policy.
use leptos::{mount::mount_to, prelude::*};
use wasm_bindgen::{JsCast, prelude::*};
use web_sys::{
    HtmlCanvasElement, HtmlElement, WebGl2RenderingContext as Gl, WebGlBuffer, WebGlProgram,
    WebGlUniformLocation, WebGlVertexArrayObject,
};

const WIDTH: i32 = 480;
const HEIGHT: i32 = 320;
const VERTEX: &str = "#version 300 es\nlayout(location=0) in vec3 position; uniform mat4 clip; void main(){gl_Position=clip*vec4(position,1.);}";
const FRAGMENT: &str = "#version 300 es\nprecision highp float; uniform vec3 tileColor; out vec4 pixel; void main(){pixel=vec4(tileColor,1.);}";

struct Tile {
    vao: WebGlVertexArrayObject,
    positions: WebGlBuffer,
    indices: [WebGlBuffer; 2],
    counts: [i32; 2],
}

#[wasm_bindgen]
pub struct TerrainRasterView {
    _owner: leptos::mount::UnmountHandle<<AnyView as Render>::State>,
    gl: Gl,
    program: WebGlProgram,
    clip: WebGlUniformLocation,
    tile_color: WebGlUniformLocation,
    tiles: Vec<Tile>,
}

#[wasm_bindgen]
impl TerrainRasterView {
    #[wasm_bindgen(constructor)]
    pub fn new(host: HtmlElement) -> Result<TerrainRasterView, JsError> {
        let owner = mount_to(host.clone(), || {
            view! {
                <canvas width=WIDTH height=HEIGHT data-terrain-raster="rust"
                    aria-label="Leptos Rust raster terrain"></canvas>
            }
            .into_any()
        });
        let canvas = host
            .query_selector("[data-terrain-raster=rust]")
            .ok()
            .flatten()
            .and_then(|c| c.dyn_into::<HtmlCanvasElement>().ok())
            .ok_or_else(|| JsError::new("Leptos canvas not mounted"))?;
        let attributes = web_sys::WebGlContextAttributes::new();
        attributes.set_antialias(false);
        let gl = canvas
            .get_context_with_context_options("webgl2", &attributes)
            .ok()
            .flatten()
            .and_then(|c| c.dyn_into::<Gl>().ok())
            .ok_or_else(|| JsError::new("WebGL2 required"))?;
        let program = gl
            .create_program()
            .ok_or_else(|| JsError::new("WebGL program"))?;
        for (kind, source) in [(Gl::VERTEX_SHADER, VERTEX), (Gl::FRAGMENT_SHADER, FRAGMENT)] {
            let shader = gl
                .create_shader(kind)
                .ok_or_else(|| JsError::new("WebGL shader"))?;
            gl.shader_source(&shader, source);
            gl.compile_shader(&shader);
            if gl
                .get_shader_parameter(&shader, Gl::COMPILE_STATUS)
                .as_bool()
                != Some(true)
            {
                gl.delete_shader(Some(&shader));
                gl.delete_program(Some(&program));
                return Err(JsError::new("Terrain witness shader compilation failed"));
            }
            gl.attach_shader(&program, &shader);
            gl.delete_shader(Some(&shader));
        }
        gl.link_program(&program);
        let clip = gl
            .get_uniform_location(&program, "clip")
            .ok_or_else(|| JsError::new("Terrain clip matrix uniform"))?;
        let tile_color = gl
            .get_uniform_location(&program, "tileColor")
            .ok_or_else(|| JsError::new("Terrain tile color uniform"))?;
        gl.use_program(Some(&program));
        gl.viewport(0, 0, WIDTH, HEIGHT);
        gl.enable(Gl::DEPTH_TEST);
        gl.enable(Gl::CULL_FACE);
        gl.clear_color(0., 0., 0., 1.);
        Ok(Self {
            _owner: owner,
            gl,
            program,
            clip,
            tile_color,
            tiles: Vec::new(),
        })
    }

    pub fn add_tile(
        &mut self,
        positions: &[f32],
        fine: &[u32],
        coarse: &[u32],
    ) -> Result<(), JsError> {
        if self.tiles.len() >= 2
            || positions.len() != 289 * 3
            || fine.len() != 1536
            || coarse.len() != 648
            || !positions.iter().all(|p| p.is_finite())
            || fine.iter().chain(coarse).any(|&i| i >= 289)
        {
            return Err(JsError::new("Expected admitted terrain witness payload"));
        }
        let gl = &self.gl;
        let vao = gl
            .create_vertex_array()
            .ok_or_else(|| JsError::new("WebGL vertex array"))?;
        gl.bind_vertex_array(Some(&vao));
        let positions_buffer = gl
            .create_buffer()
            .ok_or_else(|| JsError::new("WebGL vertex buffer"))?;
        gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&positions_buffer));
        gl.buffer_data_with_array_buffer_view(
            Gl::ARRAY_BUFFER,
            &js_sys::Float32Array::from(positions),
            Gl::STATIC_DRAW,
        );
        gl.enable_vertex_attrib_array(0);
        gl.vertex_attrib_pointer_with_i32(0, 3, Gl::FLOAT, false, 0, 0);
        let upload = |indices: &[u32]| {
            let buffer = gl
                .create_buffer()
                .ok_or_else(|| JsError::new("WebGL index buffer"))?;
            gl.bind_buffer(Gl::ELEMENT_ARRAY_BUFFER, Some(&buffer));
            gl.buffer_data_with_array_buffer_view(
                Gl::ELEMENT_ARRAY_BUFFER,
                &js_sys::Uint32Array::from(indices),
                Gl::STATIC_DRAW,
            );
            Ok::<_, JsError>(buffer)
        };
        let indices = [upload(fine)?, upload(coarse)?];
        self.tiles.push(Tile {
            vao,
            positions: positions_buffer,
            indices,
            counts: [fine.len() as i32, coarse.len() as i32],
        });
        Ok(())
    }

    pub fn draw(&self, clip: &[f32], choices: &[u8]) -> Result<u32, JsError> {
        if clip.len() != 16
            || !clip.iter().all(|v| v.is_finite())
            || choices.len() != self.tiles.len()
            || choices.iter().any(|&i| i > 1)
        {
            return Err(JsError::new(
                "Expected one shared camera matrix and one valid choice per tile",
            ));
        }
        let gl = &self.gl;
        gl.clear(Gl::COLOR_BUFFER_BIT | Gl::DEPTH_BUFFER_BIT);
        gl.uniform_matrix4fv_with_f32_array(Some(&self.clip), false, clip);
        let mut triangles = 0;
        for (i, (tile, &choice)) in self.tiles.iter().zip(choices).enumerate() {
            gl.uniform3f(
                Some(&self.tile_color),
                if i == 0 { 1. } else { 0. },
                if i == 0 { 0. } else { 1. },
                0.,
            );
            let j = usize::from(choice);
            gl.bind_vertex_array(Some(&tile.vao));
            gl.bind_buffer(Gl::ELEMENT_ARRAY_BUFFER, Some(&tile.indices[j]));
            gl.draw_elements_with_i32(Gl::TRIANGLES, tile.counts[j], Gl::UNSIGNED_INT, 0);
            triangles += tile.counts[j] as u32 / 3;
        }
        Ok(triangles)
    }

    pub fn pixels(&self) -> Result<Vec<u8>, JsError> {
        let mut pixels = vec![0; (WIDTH * HEIGHT * 4) as usize];
        self.gl
            .read_pixels_with_opt_u8_array(
                0,
                0,
                WIDTH,
                HEIGHT,
                Gl::RGBA,
                Gl::UNSIGNED_BYTE,
                Some(&mut pixels),
            )
            .map_err(|_| JsError::new("Cannot read terrain raster pixels"))?;
        Ok(pixels)
    }
}

impl Drop for TerrainRasterView {
    fn drop(&mut self) {
        for t in &self.tiles {
            self.gl.delete_vertex_array(Some(&t.vao));
            self.gl.delete_buffer(Some(&t.positions));
            for i in &t.indices {
                self.gl.delete_buffer(Some(i));
            }
        }
        self.gl.delete_program(Some(&self.program));
    }
}
