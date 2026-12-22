//! The native side of a session whose authority runs `@this-rs/3d/session`:
//! the same messages, in JSON or in their compact form, and a client of the
//! views, which is told what lies around its actor and simulates nothing.
//! Bytes are carried by whoever uses it.

mod compact;
mod message;
mod value;
mod view;

pub use compact::{pack, unpack};
pub use message::{
    Codec, FromHost, NET_VERSION, Refused, Row, Who, command, decode, encode, hello, seen,
};
pub use value::{Value, document_digest};
pub use view::{Entity, Status, Verdict, ViewClient};
