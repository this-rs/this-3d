#![no_std]
//! World data shared by an authoritative server and its clients: deterministic
//! terrain chunks and pose replication. No transport, clock, I/O or renderer.
extern crate alloc;

pub mod chunks;
pub mod host;
pub mod input;
pub mod replication;
pub mod sync;

pub mod terrain_edit;

pub mod terrain_lod;

pub mod terrain_relief;

pub mod terrain_source;

pub mod terrain_tile;

#[cfg(all(feature = "web", target_arch = "wasm32"))]
#[doc(hidden)]
pub mod web;
