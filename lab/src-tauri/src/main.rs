use tauri::webview::PageLoadEvent;

fn main() {
    tauri::Builder::default()
        .on_page_load(|view, page| {
            if page.event() == PageLoadEvent::Finished
                && page.url().scheme() == "tauri"
                && view.window().is_visible().unwrap_or(false)
            {
                println!("Fenêtre du laboratoire ouverte ; page locale chargée.");
            }
        })
        .run(tauri::generate_context!())
        .expect("Impossible de lancer le laboratoire desktop");
}
