//! Generate the divided storefront door fixture for native-world replay.
mod door_fixture;
use this_3d_places::opening::TimberStyle;

fn main() -> Result<(), String> {
    door_fixture::emit(
        "nadir/1/front/15/16383/16384/13721/waterfront/1/2/2",
        "section-1-bay-1",
        TimberStyle::Divided,
    )
}
