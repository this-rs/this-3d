#![cfg(not(target_arch = "wasm32"))]

use leptos::prelude::*;
use this_3d_leptos::{Backend, SceneView};

#[test]
fn server_view_has_an_escaped_label_and_never_exposes_scene_json() {
    Owner::new().with(|| {
        let source = RwSignal::new(r#"{"title":"<script>private</script>"}"#.to_owned());
        let backend = RwSignal::new(Backend::Three);
        let width = RwSignal::new(128u32);
        let output = view! {
            <SceneView source=source width=width height=64u32 backend=backend label="Glass & light" />
        }
        .to_html();
        assert!(output.contains("Glass &amp; light"), "{output}");
        assert!(output.contains("role=\"img\""));
        assert!(!output.contains("canvas") && !output.contains("private"));
    });
}
