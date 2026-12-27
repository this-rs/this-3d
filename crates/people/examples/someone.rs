//! `cargo run --release -p this-3d-people --example someone -- <seed> <out.glb> [key=value…]`: a person in a file. Keys: sex (-1 to 1), age, skin (0 to 1), beard, top, sides
//! (metres), brown, red, grey, gone, curl, freckles, side (of its picture), hair (the part of it that is kept), say (a text), joy, anger, sorrow, surprise (0 to 1), and any trait, in deviations: « nose width=1.5 ».
use this_3d_people::{fit::Wish, genes::Genes, glb, model::Model, person::{Finish, make}, speech};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let seed: u64 = a.first().ok_or("a seed")?.parse()?;
    let given = |k: &str| a[2..].iter().find_map(|x| x.strip_prefix(k)?.strip_prefix('='));
    let number = |k: &str| given(k).and_then(|v| v.parse::<f32>().ok());
    let any = Genes::anyone(seed);
    let mut g = Genes::drawn(seed, number("sex").unwrap_or(any.sex), number("age").unwrap_or(any.age), number("skin").unwrap_or(any.melanin));
    for (k, v) in [("beard", &mut g.hair.beard), ("top", &mut g.hair.top), ("sides", &mut g.hair.sides), ("brown", &mut g.hair.brown), ("red", &mut g.hair.red), ("grey", &mut g.hair.grey), ("gone", &mut g.hair.gone), ("curl", &mut g.hair.curl), ("freckles", &mut g.freckles)] { if let Some(x) = number(k) { *v = x; } }
    let m = Model::shipped();
    let wishes: Vec<Wish> = a[2..].iter().filter_map(|x| { let (k, v) = x.split_once('=')?; let v: f32 = v.parse().ok()?; Wish::of(m, k, v - 0.15, v + 0.15) }).collect();
    let g = g.settled(m, &wishes)?;
    println!("{} of {:.0}, skin {:.2}, hair {:.2}/{:.2}, grey {:.2}", if g.sex > 0.0 { "a man" } else { "a woman" }, g.age, g.melanin, g.hair.brown, g.hair.red, g.hair.grey);
    let t = std::time::Instant::now();
    let p = make(&g, Finish { side: number("side").unwrap_or(4096.0) as usize, hair: number("hair").unwrap_or(1.0), ..Finish::default() });
    println!("made in {:?}: {} vertices, {} hairs", t.elapsed(), p.skins.iter().map(|s| s.0.places.len()).sum::<usize>() + p.mouth.places.len(), p.skins.iter().map(|s| s.2.len()).sum::<usize>());
    const FEELS: [(&str, &[(&str, f32)]); 4] = [
        ("joy", &[("mouthSmile_L", 0.8), ("mouthSmile_R", 0.76), ("cheekSquint_L", 0.65), ("cheekSquint_R", 0.65), ("eyeSquint_L", 0.3), ("eyeSquint_R", 0.3), ("mouthUpperUp_L", 0.3), ("mouthUpperUp_R", 0.3), ("mouthLowerDown_L", 0.25), ("mouthLowerDown_R", 0.25), ("jawOpen", 0.06)]),
        ("anger", &[("browDown_L", 0.9), ("browDown_R", 0.95), ("noseSneer_L", 0.5), ("noseSneer_R", 0.55), ("eyeSquint_L", 0.4), ("eyeSquint_R", 0.4), ("mouthPress_L", 0.5), ("mouthPress_R", 0.5), ("mouthFrown_L", 0.3), ("mouthFrown_R", 0.3)]),
        ("sorrow", &[("browInnerUp_L", 0.85), ("browInnerUp_R", 0.85), ("mouthFrown_L", 0.65), ("mouthFrown_R", 0.6), ("eyeSquint_L", 0.25), ("eyeSquint_R", 0.25), ("mouthShrugLower", 0.35)]),
        ("surprise", &[("browInnerUp_L", 0.8), ("browInnerUp_R", 0.8), ("browOuterUp_L", 0.8), ("browOuterUp_R", 0.8), ("eyeWide_L", 0.7), ("eyeWide_R", 0.7), ("jawOpen", 0.3)]),
    ];
    let spirit: Vec<(&str, f32)> = FEELS.iter().flat_map(|(n, s)| { let k = number(n).unwrap_or(0.0); s.iter().filter(move |_| k > 0.0).map(move |(e, w)| (*e, w * k)) }).collect();
    let mut plays = vec![("repos".to_owned(), speech::live(12.0, &p.names, &spirit, seed))];
    if let Some(t) = given("say") { plays.push(("parler".into(), speech::speak(t, &p.names, &spirit, seed))); }
    // Each feeling held, and each expression alone, to be looked at.
    let held = |s: &[(&str, f32)]| { let w: Vec<f32> = p.names.iter().map(|n| s.iter().find(|(e, _)| e == n).map_or(0.0, |x| x.1)).collect(); speech::Play { times: vec![0.0, 1.0], weights: vec![w.clone(), w], gaze: vec![[0.0; 2]; 2] } };
    for (n, s) in FEELS { plays.push((n.into(), held(s))); }
    plays.push(("open".into(), held(&[("jawOpen", 0.55), ("mouthLowerDown_L", 0.3), ("mouthLowerDown_R", 0.3), ("mouthUpperUp_L", 0.45), ("mouthUpperUp_R", 0.45)])));
    plays.push(("shut".into(), held(&[("eyeBlink_L", 1.0), ("eyeBlink_R", 1.0)])));
    let f = glb::write(&p, &plays.iter().map(|(n, p)| (n.as_str(), p.clone())).collect::<Vec<_>>())?;
    println!("{} Ko", f.len() / 1024);
    std::fs::write(a.get(1).ok_or("a file to write")?, f)?;
    Ok(())
}
