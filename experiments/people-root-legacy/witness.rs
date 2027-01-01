//! This external consumer compiles unmodified against the original and the candidate.
//! Public deterministic seed only; no external asset or user data.
use std::{fs, path::PathBuf};
use this_3d_people::{
    attire::Attire,
    genes::Genes,
    glb::{self, Form},
    locks::Long,
    model::Model,
    person::{self, Finish, Person},
};

fn old_literals(p: Person) -> Person {
    Person {
        genes: p.genes,
        names: p.names,
        skins: p.skins,
        locks: p.locks.map(|part| {
            part.into_iter()
                .map(|l| Long {
                    nodes: l.nodes,
                    colour: l.colour,
                    wide: l.wide,
                    on: l.on,
                })
                .collect()
        }),
        mouth: p.mouth,
        eyes: p.eyes,
        joints: p.joints,
        body: p.body,
        became: p.became,
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let out = PathBuf::from(std::env::args_os().nth(1).ok_or("output directory")?);
    fs::create_dir_all(&out)?;
    let seed = 31;
    let wear = Attire::drawn(seed);
    let finish = Finish {
        side: 128,
        rounds: 0,
        hair: 0.1,
        close: false,
        body: false,
    };
    for (name, empty) in [("long", false), ("no-long", true)] {
        let mut g = Genes::drawn(seed, -1., 26., 0.3)
            .settled(Model::shipped(), &[])
            .unwrap();
        if empty {
            g.hair.top = 0.005;
        }
        let p = old_literals(person::make(&g, &wear, finish));
        let replay = old_literals(person::make(&g, &wear, finish));
        let count = p.locks.iter().map(Vec::len).sum::<usize>();
        assert_eq!(count == 0, empty, "native fixture hair population: {name}");
        eprintln!("{name}: {count} native long guides");
        for (label, form) in [
            ("portrait", Form::Portrait),
            ("lead", Form::Lead),
            ("scene", Form::Scene),
        ] {
            let bytes = glb::write_as(&p, &[], form)?;
            // Refuse nondeterminism inside either checkout before cross-build cmp.
            assert_eq!(bytes, glb::write_as(&replay, &[], form)?);
            assert_eq!(&bytes[..4], b"glTF");
            let n = u32::from_le_bytes(bytes[12..16].try_into()?) as usize;
            let json = std::str::from_utf8(&bytes[20..20 + n])?;
            assert!(!json.contains("rootAnchors") && !json.contains("longHairAdmission"));
            fs::write(out.join(format!("{name}-{label}.glb")), bytes)?;
        }
    }
    Ok(())
}
