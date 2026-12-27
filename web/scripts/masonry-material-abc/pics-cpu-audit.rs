// Independent witness calls the existing production PICS index and CPU wave decoder.
use std::{fs, path::Path};
use this_3d_clusters::{pictures::Index,waves};
fn main(){
 let b=fs::read(Path::new("masonry-uv.pics")).unwrap();let idx=Index::read(&b).unwrap();assert_eq!(idx.pictures.len(),2);assert_eq!(idx.pages.len(),684);assert_eq!(idx.pictures[0].shelf.size,[2048,2048]);assert_eq!(idx.pictures[0].shelf,idx.pictures[1].shelf);assert_eq!(idx.pictures[0].beyond,idx.pictures[1].beyond);assert_eq!(idx.pictures[0].first,0);assert_eq!(idx.pictures[1].first,342);assert_eq!(idx.pictures[0].mean,idx.pictures[1].mean);
 let mut max=[0f32;9];let mut differing=[0u64;9];let mut neutral_max=0f32;let mut normal_real=0u64;let mut pixels=0u64;let mut all_pairs=0u64;let mut nonoverlap=Vec::new();
 let get=|i:usize| {let (at,len)=idx.pages[i];let a=usize::try_from(at).unwrap();let z=a.checked_add(len as usize).unwrap();assert!(a%4==0&&z<=b.len());let p=&b[a..z];assert!(waves::is_whole(p));waves::opened(p).unwrap()};
 for (at,len) in &idx.pages{nonoverlap.push((*at,*at+u64::from(*len)));}nonoverlap.sort_unstable();assert!(nonoverlap.windows(2).all(|w|w[0].1<=w[1].0));
 for i in 0..342{let a=get(i);let c=get(i+342);assert_eq!(a.len(),c.len());assert_eq!(a.len(),144*144);all_pairs+=1;for (x,y) in a.iter().zip(&c){pixels+=1;for k in 0..9{assert!(x[k].is_finite()&&y[k].is_finite());let v=(x[k]-y[k]).abs();max[k]=max[k].max(v);if v!=0.0{differing[k]+=1;}}neutral_max=neutral_max.max((x[4]-127.5).abs()).max((x[5]-127.5).abs());if (y[4]-127.5).abs()>1.0||(y[5]-127.5).abs()>1.0{normal_real+=1;}}}
 for k in [0,1,2,3,6,8]{assert_eq!(differing[k],0,"unexpected color/roughness/metal/AO channel difference {k}");}assert!(neutral_max<=0.01,"neutral normal changed: {neutral_max}");assert!(normal_real>pixels/4);
 println!("{{\"pictures\":2,\"pages\":684,\"pairedPages\":{all_pairs},\"decodedTexelsPerPicture\":{pixels},\"maxChannelDelta\":{max:?},\"differingTexelsByChannel\":{differing:?},\"neutralLeanMaxDeviation\":{neutral_max},\"normalRealTexels\":{normal_real},\"status\":\"production CPU decode of all actual pages; no GPU texture residency claim\"}}");
}
