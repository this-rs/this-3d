// language: metal3.0
#include <metal_stdlib>
#include <simd/simd.h>

using metal::uint;

struct _mslBufferSizes {
    uint size1;
    uint size2;
    uint size4;
    uint size5;
    uint size11;
    uint size12;
    uint size14;
};

struct View {
    metal::float4x4 clip;
    metal::float4x4 before;
    metal::packed_float3 eye;
    float focal;
    metal::uint2 size;
    float near;
    uint things;
    uint flags;
    uint show;
    metal::uint2 outer;
    metal::float4 sun;
    metal::float4 sunlight;
    metal::float4 above;
    metal::float4 below;
    metal::float4 behind;
    metal::float4 aside;
    uint sky;
    uint fog;
    uint tone;
    float exposure;
    metal::float4 zenith;
    metal::float4 horizon;
    metal::float4 ground;
    metal::float4 mist;
    metal::float4 limits;
    metal::uint2 tiles;
    uint tile;
    uint count;
};
struct Thing {
    metal::float3x4 now;
    metal::float3x4 before;
    uint mesh;
    float scale;
    uint matter;
    uint bones;
};
typedef uint type_7[1];
typedef Thing type_8[1];
struct Mesh {
    uint nodes;
    uint clusters;
    uint geometry;
    float step;
    float uv_step;
    char _pad5[12];
    metal::float3 center;
    metal::packed_float3 half_;
    uint rough;
    bool closed;
    char _pad9[15];
};
struct Drawn {
    metal::packed_float3 low;
    uint how;
    uint corners;
    uint places;
    uint thing;
    uint cluster;
};
struct Matter {
    metal::packed_float3 color;
    float roughness;
    metal::packed_float3 emission;
    float metal_;
    float ior;
    uint leaf;
    uint sides;
    uint mean;
};
struct type_13 {
    metal::float4 inner[128];
};
struct Surface {
    metal::float3 normal;
    metal::packed_float3 view;
    float seen;
    metal::float3 body;
    metal::float3 clear;
    metal::float3 tinted;
    metal::float3 again;
    metal::float3 ambient;
    metal::packed_float3 shine;
    float a2_;
};
struct Sun {
    metal::float3 right;
    metal::float3 up;
    metal::float3 toward;
};
struct Lamp {
    metal::packed_float3 at;
    float reach;
    metal::packed_float3 light;
    float decay;
    metal::packed_float3 along;
    float cone;
    float inner;
    float size;
    uint flags;
    uint spare;
};
typedef metal::uint4 type_18[1];
struct Fall {
    metal::float3 light;
    metal::float3 mirrored;
};
struct Square {
    metal::float2 corner;
    uint layer;
    char _pad2[4];
};
struct Laid {
    metal::float2 at;
    metal::float2 right;
    metal::float2 down;
};
struct Sides {
    metal::uint2 bits;
    metal::float2 size;
    metal::uint2 beyond;
};
struct Inside {
    metal::float2 at;
    metal::float2 way;
};
struct Spot {
    uint leaf;
    char _pad1[4];
    metal::float2 at;
};
struct Dressed {
    Matter matter;
    metal::packed_float3 lean;
    float agree;
    float hollow;
    char _pad4[12];
};
struct Look {
    metal::float4 color;
    metal::float4 bump;
};
typedef Drawn type_22[1];
struct Borne {
    metal::float3 spot;
    metal::float3 was;
    metal::float3 out;
    metal::float3 way;
};
typedef Matter type_24[1];
struct type_25 {
    uint inner[12];
};
struct type_26 {
    uint inner[1536];
};
struct type_27 {
    uint inner[49152];
};
struct Book {
    metal::float4 sun;
    uint anew;
    float coarser;
    float lamps_coarser;
    uint by_sun;
    uint free;
    uint idle;
    uint used;
    uint taken;
    uint young;
    uint since;
    uint doubt;
    uint most;
    type_25 many;
    type_26 wanted;
    type_26 stirred;
    type_26 fresh;
    type_27 held;
    type_26 asked;
    type_26 busy;
};
struct Face {
    metal::float3x3 clip;
    metal::float3x3 world;
    metal::float3x3 normal;
    metal::float3 agree;
    metal::float3x3 was;
};
struct Corner {
    metal::float3 clip;
    metal::float3 world;
    metal::packed_float3 normal;
    float agree;
    metal::float3 own;
    metal::float3 was;
    metal::float3 way;
};
struct Own {
    metal::float3x3 world;
    metal::float3 point;
    metal::packed_float3 across;
    float rough;
    float narrow;
    float edge;
    char _pad6[8];
};
struct Sixteen {
    metal::float2 middle;
    bool lamp;
    char _pad2[7];
    metal::float2 part;
    float high;
    float right;
    float down;
    char _pad6[4];
};
struct Reach {
    metal::float3 first;
    metal::float3 right;
    metal::float3 down;
};
struct Spot_1 {
    metal::float2 at;
    float high;
    char _pad2[4];
    metal::float2 slope;
    float steep;
    char _pad4[4];
};
struct Nook {
    uint lamp;
    uint face;
    char _pad2[8];
    metal::packed_float3 at;
    float near;
    metal::float2 plane;
    float steep;
    char _pad6[4];
};
struct Looked {
    float all;
    uint which;
    float own;
    float guess;
    float chance;
};
struct Brought {
    metal::packed_float3 light;
    float slant;
    metal::float3 to;
};
struct Around {
    metal::float3 light;
    metal::packed_float3 mirrored;
    float share;
};
struct Told {
    metal::float4 light;
    metal::float2 moved;
    metal::float2 lit;
};
constant uint FAST = 1u;
constant uint FINE = 2u;
constant uint BARE = 4u;
constant uint ANEW = 8u;
constant uint BRIGHT = 16u;
constant uint STEADY = 32u;
constant uint KNOWN = 64u;
constant uint BOUNCED = 128u;
constant uint WHOLE = 256u;
constant uint LAID_SO = 1073741824u;
constant uint BENT = 2147483648u;
constant metal::float3 NIGHT = metal::float3(0.0, 0.0003, 0.00075);
constant uint OWN = 120u;
constant uint RIM = 4u;
constant uint WIDE = 128u;
constant uint SHEET = 32u;
constant uint ACROSS = 64u;
constant uint LEVELS = 12u;
constant uint SOFTER = 3u;
constant uint BITS = 128u;
constant uint CASTS = 1u;
constant uint MOVED = 2u;
constant metal::uint3 PARTS = metal::uint3(16u, 9u, 24u);
constant uint STEPS_OF_LAMP = 9u;
constant uint ROWS_OF_FACE = 66u;
constant uint ROWS_OF_LAMP = 396u;
constant uint VIEWS_OF_LAMP = 54u;
constant uint WANTED = 0u;
constant uint STIRRED = 396u;
constant uint FRESH = 792u;
constant uint BUSY = 1188u;
constant uint OVER = 1584u;
constant uint PARTED = 1980u;
constant uint MANY = 2376u;
constant uint MANY_PARTED = 2436u;
constant uint HELD = 2496u;
constant uint ASKED = 15168u;
constant uint BLOCK = 15564u;
constant uint TILES = 65536u;
constant uint SPOT = 12u;
constant uint PAST = 8u;
constant uint SOFT = 8u;
constant uint PAST_AT = 786432u;
constant uint SOFT_AT = 1835008u;
constant uint STIR_AT = 2883584u;
constant uint BLOCKS_ROOM = 2048u;
constant uint UNREST_AT = 2885632u;
constant uint KEPT_AT = 2885636u;
constant uint KEPT = 16u;
constant uint WALK_AT = 3934212u;
constant uint WALK = 8u;
constant uint WALKERS = 8u;
constant uint MENDS = 128u;
constant uint STOPS_AT = 4065284u;
constant uint STOP = 12u;
constant uint STOPS = 4u;
constant uint MET_AT = 4851716u;
constant uint MET = 4u;
constant uint MET_NOBODY = 4294967295u;
constant uint MET_INSIDE = 4294967294u;
constant uint GUIDE_AT = 5113860u;
constant uint GUIDES_ROOM = 4096u;
constant uint GUIDE = 64u;
constant uint ASIDE_AT = 5376004u;
constant uint SMALL_LEVEL = 6u;
constant uint LOOKS = 1u;
constant uint SORT_WIDE = 64u;
constant uint SORTS = 2u;
constant uint NOT_BORNE = 0u;
constant bool PICTURES = true;
constant bool BENDS = false;
constant bool LAMPS = true;
constant bool SORTED = false;
constant bool EACH = false;
constant bool SHOWS = false;

float number(
    uint at,
    device type_7 const& words,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e3 = words[metal::min(unsigned(at), (_buffer_sizes.size1 - 0 - 4) / 4)];
    return as_type<float>(_e3);
}

metal::float3 triple(
    uint at_1,
    device type_7 const& words,
    constant _mslBufferSizes& _buffer_sizes
) {
    float _e1 = number(at_1, words, _buffer_sizes);
    float _e4 = number(at_1 + 1u, words, _buffer_sizes);
    float _e7 = number(at_1 + 2u, words, _buffer_sizes);
    return metal::float3(_e1, _e4, _e7);
}

Mesh mesh_of(
    uint k,
    device type_7 const& words,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint at_16 = words[metal::min(unsigned(2u * k), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e10 = words[metal::min(unsigned(at_16 + 2u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e16 = words[metal::min(unsigned(at_16 + 4u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e22 = words[metal::min(unsigned(at_16 + 6u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    float _e26 = number(at_16 + 8u, words, _buffer_sizes);
    float _e29 = number(at_16 + 10u, words, _buffer_sizes);
    metal::float3 _e32 = triple(at_16 + 16u, words, _buffer_sizes);
    metal::float3 _e35 = triple(at_16 + 20u, words, _buffer_sizes);
    uint _e42 = words[metal::min(unsigned((2u * k) + 1u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e47 = words[metal::min(unsigned(at_16 + 23u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    return Mesh {at_16 + _e10, at_16 + _e16, at_16 + _e22, _e26, _e29, {}, _e32, _e35, _e42, _e47 == 1u};
}

float off_by(
    float step,
    uint told
) {
    uint most = told & 65535u;
    return (most == 0u) ? 0.0 : ((most == 65535u) ? 1000000000000000000000000000000.0 : (as_type<float>((most + 256000u) << 12u) * step));
}

metal::float3 way_of(
    metal::float2 pixel,
    constant View& view
) {
    float _e5 = view.clip[0].w;
    float _e10 = view.clip[1].w;
    float _e15 = view.clip[2].w;
    metal::float3 z = metal::float3(_e5, _e10, _e15);
    metal::float4 _e19 = view.aside;
    metal::uint2 _e27 = view.size;
    metal::float2 aside = (_e19.xy * metal::float2(2.0, -2.0)) / static_cast<metal::float2>(_e27);
    float _e34 = view.clip[0].x;
    float _e39 = view.clip[1].x;
    float _e44 = view.clip[2].x;
    metal::float3 x = metal::float3(_e34, _e39, _e44) - (z * aside.x);
    float _e53 = view.clip[0].y;
    float _e58 = view.clip[1].y;
    float _e63 = view.clip[2].y;
    metal::float3 y_1 = metal::float3(_e53, _e58, _e63) - (z * aside.y);
    metal::float4 _e70 = view.aside;
    metal::uint2 _e75 = view.size;
    metal::float2 at_17 = ((((pixel - _e70.xy) / static_cast<metal::float2>(_e75)) * 2.0) - metal::float2(1.0)) * metal::float2(1.0, -1.0);
    return ((x * (at_17.x / metal::dot(x, x))) + (y_1 * (at_17.y / metal::dot(y_1, y_1)))) + z;
}

metal::float3 put(
    metal::float3x4 rows,
    metal::float3 p
) {
    return metal::float4(p, 1.0) * rows;
}

metal::float3 turned(
    metal::float3x4 rows_1,
    metal::float3 v
) {
    return metal::float4(v, 0.0) * rows_1;
}

uint vertices_of(
    uint how
) {
    return ((how >> 7u) & 127u) + 1u;
}

uint naga_div(uint lhs, uint rhs) {
    return lhs / metal::select(rhs, 1u, rhs == 0u);
}

uint naga_mod(uint lhs, uint rhs) {
    return lhs % metal::select(rhs, 1u, rhs == 0u);
}

uint corner_of(
    Drawn it,
    uint triangle,
    uint k_1,
    device type_7 const& words,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint byte = (3u * triangle) + k_1;
    uint _e12 = words[metal::min(unsigned(it.corners + naga_div(byte, 4u)), (_buffer_sizes.size1 - 0 - 4) / 4)];
    return (_e12 >> (8u * naga_mod(byte, 4u))) & 255u;
}

uint some(
    uint low,
    uint high,
    uint at_2,
    uint many
) {
    uint lower = (at_2 >= 32u) ? 0u : (low >> (at_2 & 31u));
    uint upper = (at_2 >= 32u) ? (high >> (at_2 & 31u)) : ((at_2 > 0u) ? (high << ((32u - at_2) & 31u)) : 0u);
    return (lower | upper) & ((1u << many) - 1u);
}

metal::float3 place_of(
    Drawn it_1,
    uint vertex_,
    device type_7 const& words,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint long_ = (it_1.how >> 29u) & 1u;
    metal::uint3 bits_1 = (metal::uint3(it_1.how) >> metal::uint3(14u, 19u, 24u)) & metal::uint3(31u);
    uint at_18 = it_1.places + (vertex_ << long_);
    uint low_1 = words[metal::min(unsigned(at_18), (_buffer_sizes.size1 - 0 - 4) / 4)];
    if (long_ == 0u) {
        metal::uint3 mask = (metal::uint3(1u) << bits_1) - metal::uint3(1u);
        return it_1.low + static_cast<metal::float3>((metal::uint3(low_1) >> metal::uint3(0u, bits_1.x, (bits_1.x + bits_1.y) & 31u)) & mask);
    }
    uint high_2 = words[metal::min(unsigned(at_18 + 1u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e53 = some(low_1, high_2, 0u, bits_1.x);
    uint _e56 = some(low_1, high_2, bits_1.x, bits_1.y);
    uint _e61 = some(low_1, high_2, bits_1.x + bits_1.y, bits_1.z);
    return it_1.low + static_cast<metal::float3>(metal::uint3(_e53, _e56, _e61));
}

uint skins_of(
    Drawn it_2
) {
    uint _e3 = vertices_of(it_2.how);
    return it_2.places + (_e3 << ((it_2.how >> 29u) & 1u));
}

uint looks_of(
    Drawn it_3
) {
    uint _e1 = skins_of(it_3);
    uint _e5 = vertices_of(it_3.how);
    return _e1 + (((it_3.how & BENT) != 0u) ? (3u * _e5) : 0u);
}

metal::float3x3 across_of(
    metal::float3x4 rows_2
) {
    metal::float3 x_1 = metal::float3(rows_2[0].x, rows_2[1].x, rows_2[2].x);
    metal::float3 y_2 = metal::float3(rows_2[0].y, rows_2[1].y, rows_2[2].y);
    metal::float3 z_1 = metal::float3(rows_2[0].z, rows_2[1].z, rows_2[2].z);
    return metal::float3x3(metal::cross(y_2, z_1), metal::cross(z_1, x_1), metal::cross(x_1, y_2));
}

uint hanging(
    Drawn it_4,
    Mesh mesh
) {
    uint _e3 = vertices_of(it_4.how);
    uint _e4 = looks_of(it_4);
    return (_e4 + (_e3 << ((mesh.uv_step > 0.0) ? 1u : 0u))) + (((it_4.how & LAID_SO) != 0u) ? naga_div(_e3 + 1u, 2u) : 0u);
}

metal::float3 unfolded(
    uint code
) {
    metal::float2 p_4 = (static_cast<metal::float2>(metal::uint2(code, code >> 11u) & metal::uint2(2047u)) / metal::float2(1023.0)) - metal::float2(1.0);
    float z_2 = (1.0 - metal::abs(p_4.x)) - metal::abs(p_4.y);
    float over = metal::max(-(z_2), 0.0);
    return metal::normalize(metal::float3(p_4 + metal::select(metal::float2(over), metal::float2(-(over)), p_4 >= metal::float2(0.0)), z_2));
}

metal::float3 decoded(
    metal::float3 told_1
) {
    return metal::select(metal::pow((told_1 + metal::float3(0.055)) / metal::float3(1.055), metal::float3(2.4)), told_1 / metal::float3(12.92), told_1 <= metal::float3(0.04045));
}

metal::float2 lost(
    uint i,
    constant type_13& table
) {
    metal::float4 two = table.inner[metal::min(unsigned(naga_div(i, 2u)), 127u)];
    return (naga_mod(i, 2u) == 1u) ? two.zw : two.xy;
}

metal::uint2 naga_f2u32(metal::float2 value) {
    return static_cast<metal::uint2>(metal::clamp(value, 0.0, 4294967000.0));
}

metal::float2 bounced(
    float roughness,
    float slant,
    constant type_13& table
) {
    metal::float2 at_19 = metal::clamp((metal::float2(roughness, slant) * 16.0) - metal::float2(0.5), metal::float2(0.0), metal::float2(15.0));
    metal::uint2 k_17 = metal::min(naga_f2u32(at_19), metal::uint2(14u));
    metal::float2 t = at_19 - static_cast<metal::float2>(k_17);
    uint i_2 = (k_17.x * 16u) + k_17.y;
    metal::float2 _e24 = lost(i_2, table);
    metal::float2 _e27 = lost(i_2 + 1u, table);
    metal::float2 _e32 = lost(i_2 + 16u, table);
    metal::float2 _e35 = lost(i_2 + 17u, table);
    return metal::mix(metal::mix(_e24, _e27, t.y), metal::mix(_e32, _e35, t.y), t.x);
}

metal::float3 schlick(
    metal::float3 head_on,
    float slant_1
) {
    float k_18 = 1.0 - metal::clamp(slant_1, 0.0, 1.0);
    float k2_ = k_18 * k_18;
    return head_on + ((metal::float3(1.0) - head_on) * ((k2_ * k2_) * k_18));
}

float facing(
    float slant_2,
    float agree
) {
    float mean = agree * slant_2;
    float spread = metal::sqrt(metal::max((1.0 - agree) * (1.0 - (slant_2 * slant_2)), 0.0));
    if (spread < 0.001) {
        return metal::max(mean, 0.0);
    }
    float z_3 = metal::clamp(mean / spread, -6.0, 6.0);
    float under = 1.0 / (1.0 + metal::exp((-1.5976 * z_3) - (((0.07056 * z_3) * z_3) * z_3)));
    return metal::max((mean * under) + ((spread * 0.3989423) * metal::exp((-0.5 * z_3) * z_3)), 0.0);
}

float lit_by(
    metal::float3 normal,
    metal::float3 eye,
    metal::float3 lamp,
    float agree_1
) {
    float slant_3 = metal::dot(normal, lamp);
    float seen_1 = metal::dot(normal, eye);
    float _e12 = facing(seen_1, agree_1);
    float lean_2 = ((1.0 - agree_1) * (metal::dot(eye, lamp) - (slant_3 * seen_1))) / metal::max(_e12 * agree_1, 0.001);
    float _e18 = facing(slant_3 + lean_2, agree_1);
    return metal::min(_e18, 1.0);
}

Surface surface_of(
    Matter matter,
    metal::float3 normal_1,
    metal::float3 eye_1,
    float bend,
    float agree_2,
    constant type_13& table
) {
    float smooth = metal::min(metal::max(matter.roughness, 0.045) + bend, 1.0);
    float slopes = (((smooth * smooth) * smooth) * smooth) + (2.0 * (1.0 - agree_2));
    float roughness_1 = metal::min(metal::sqrt(metal::sqrt(slopes)), 1.0);
    float _e24 = facing(metal::dot(normal_1, eye_1), agree_2);
    float seen_2 = metal::min(_e24, 1.0);
    float k_19 = (matter.ior - 1.0) / (matter.ior + 1.0);
    metal::float3 clear = metal::float3(k_19 * k_19);
    metal::float3 tinted = metal::mix(clear, matter.color, matter.metal_);
    metal::float3 body = matter.color * ((1.0 - matter.metal_) / 3.1415927);
    metal::float2 _e46 = bounced(roughness_1, seen_2, table);
    float kept_1 = 1.0 - _e46.x;
    metal::float3 once = (clear * (kept_1 - _e46.y)) + metal::float3(_e46.y);
    metal::float3 mean_1 = clear + ((metal::float3(1.0) - clear) / metal::float3(21.0));
    metal::float3 more_1 = ((once * mean_1) / (metal::float3(1.0) - (_e46.x * mean_1))) * _e46.x;
    float alpha = roughness_1 * roughness_1;
    metal::float3 again = metal::float3(1.0) + (tinted * (_e46.x / kept_1));
    return Surface {normal_1, eye_1, seen_2, body, clear, tinted, again, body * ((metal::float3(1.0) - once) - more_1), ((tinted * (kept_1 - _e46.y)) + metal::float3(_e46.y)) * again, alpha * alpha};
}

metal::float3 reflected(
    Surface it_5,
    metal::float3 light,
    float nl
) {
    metal::float3 half_ = metal::normalize(light + it_5.view);
    float nh = metal::clamp(metal::dot(it_5.normal, half_), 0.0, 1.0);
    float vh = metal::dot(it_5.view, half_);
    float d_2 = ((nh * nh) * (it_5.a2_ - 1.0)) + 1.0;
    float facets = it_5.a2_ / ((3.1415927 * d_2) * d_2);
    float out_2 = (nl * metal::sqrt(it_5.a2_ + (((1.0 - it_5.a2_) * it_5.seen) * it_5.seen))) + (it_5.seen * metal::sqrt(it_5.a2_ + (((1.0 - it_5.a2_) * nl) * nl)));
    float lobe = (facets * 0.5) / metal::max(out_2, 0.000001);
    metal::float3 _e53 = schlick(it_5.tinted, vh);
    metal::float3 _e59 = schlick(it_5.clear, vh);
    return ((_e53 * it_5.again) * lobe) + (it_5.body * (metal::float3(1.0) - _e59));
}

metal::float2 cloud_corner(
    metal::float2 i_1
) {
    metal::float3 p_1 = {};
    p_1 = metal::fract(i_1.xyx * metal::float3(0.1031, 0.103, 0.0973));
    metal::float3 _e9 = p_1;
    metal::float3 _e10 = p_1;
    metal::float3 _e11 = p_1;
    p_1 = _e9 + metal::float3(metal::dot(_e10, _e11.yzx + metal::float3(33.33)));
    metal::float3 _e19 = p_1;
    metal::float3 _e21 = p_1;
    metal::float3 _e24 = p_1;
    return (metal::fract((_e19.xx + _e21.yz) * _e24.zy) * 2.0) - metal::float2(1.0);
}

float cloud_noise(
    metal::float2 p_2
) {
    metal::float2 i_3 = metal::floor(p_2);
    metal::float2 f = p_2 - i_3;
    metal::float2 u = ((f * f) * f) * ((f * ((f * 6.0) - metal::float2(15.0))) + metal::float2(10.0));
    metal::float2 _e15 = cloud_corner(i_3);
    float a_1 = metal::dot(_e15, f);
    metal::float2 _e21 = cloud_corner(i_3 + metal::float2(1.0, 0.0));
    float b_3 = metal::dot(_e21, f - metal::float2(1.0, 0.0));
    metal::float2 _e31 = cloud_corner(i_3 + metal::float2(0.0, 1.0));
    float c_3 = metal::dot(_e31, f - metal::float2(0.0, 1.0));
    metal::float2 _e40 = cloud_corner(i_3 + metal::float2(1.0));
    float e = metal::dot(_e40, f - metal::float2(1.0));
    return metal::mix(metal::mix(a_1, b_3, u.x), metal::mix(c_3, e, u.x), u.y) * 1.6;
}

metal::float3 clouds(
    metal::float3 d,
    float along,
    metal::float3 kept,
    metal::float3 glow,
    metal::float3 light_1,
    constant View& view
) {
    metal::float2 at_20 = (d.xz / metal::float2(d.y * 0.55)) * 0.0002;
    metal::float2 p_5 = at_20 * 1000.0;
    float _e15 = cloud_noise(p_5);
    float _e18 = cloud_noise(p_5 * 2.0);
    float _e24 = cloud_noise(p_5 * 4.0);
    float _e30 = cloud_noise(p_5 * 8.0);
    float noisy = ((_e15 + (0.5 * _e18)) + (0.25 * _e24)) + (0.125 * _e30);
    float thick = metal::clamp((noisy * 0.7) + 0.5, 0.0, 1.0);
    float _e43 = cloud_noise(at_20 * 300.0);
    float region = (_e43 * 0.37) + 0.5;
    float least = 1.0 - metal::clamp(0.4 + ((region - 0.5) * 0.6), 0.0, 1.0);
    float far_6 = metal::smoothstep(0.0, 0.06, d.y);
    float mask_1 = metal::smoothstep(least, least + 0.3, thick) * far_6;
    float _e70 = view.zenith.y;
    float day = metal::smoothstep(-0.08, 0.3, _e70);
    float deep_4 = metal::max(0.0, thick - least);
    float beer = metal::exp(deep_4 * -4.0);
    float powder = 1.0 - (beer * beer);
    float shade = metal::mix(0.45, 1.0, metal::clamp((beer * powder) * 2.6, 0.0, 1.0));
    float silver = metal::clamp(0.51 / metal::pow(1.49 - (along * 1.4), 1.5), 0.0, 3.0);
    float rim = (mask_1 * (1.0 - mask_1)) * 4.0;
    float _e111 = view.zenith.w;
    metal::float3 sunlit = ((_e111 * kept) * 0.22) * 0.04;
    metal::float3 cloud = ((((glow * 0.04) + NIGHT) + (sunlit * shade)) + (((sunlit * silver) * rim) * 0.6)) * metal::max(day, 0.03);
    float share_3 = (1.0 - metal::exp((deep_4 * 0.4) * -12.0)) * far_6;
    metal::float3 behind = light_1 - (((0.1 * kept) * 0.04) * share_3);
    return metal::mix(behind, metal::mix(behind, cloud, kept), share_3);
}

metal::float3 sky_light(
    metal::float3 d_1,
    float disc,
    constant View& view
) {
    uint _e4 = view.sky;
    if (_e4 == 0u) {
        metal::float4 _e9 = view.behind;
        return _e9.xyz;
    }
    uint _e13 = view.sky;
    if (_e13 == 1u) {
        float height = metal::asin(metal::clamp(d_1.y, -1.0, 1.0)) * 0.63661975;
        metal::float4 _e25 = view.horizon;
        metal::float4 _e29 = view.ground;
        metal::float4 _e39 = view.horizon;
        metal::float4 _e43 = view.zenith;
        return (height >= 0.0) ? metal::mix(_e39.xyz, _e43.xyz, metal::pow(metal::max(height, 0.0), 0.6)) : metal::mix(_e25.xyz, _e29.xyz, metal::pow(metal::max(-(height), 0.0), 0.4));
    }
    metal::float4 _e55 = view.zenith;
    metal::float3 sun_3 = _e55.xyz;
    float bright = view.zenith.w;
    metal::float4 _e63 = view.horizon;
    metal::float3 molecules = _e63.xyz;
    metal::float4 _e67 = view.ground;
    metal::float3 haze = _e67.xyz;
    float zenith = metal::acos(metal::clamp(d_1.y, 0.0, 1.0));
    float through = 1.0 / (metal::cos(zenith) + (0.15 * metal::pow(93.885 - ((zenith) * 57.295779513082322865), -1.253)));
    float along_1 = metal::dot(d_1, sun_3);
    metal::float3 kept_2 = metal::exp(-((((molecules * 8400.0) * through) + ((haze * 1250.0) * through))));
    float turn = (along_1 * 0.5) + 0.5;
    float by_molecules = 0.059683103 * (1.0 + (turn * turn));
    float by_haze = 0.02864789 * metal::pow(1.64 - (1.6 * along_1), -1.5);
    metal::float3 scattered = (bright * ((molecules * by_molecules) + (haze * by_haze))) / (molecules + haze);
    metal::float3 glow_1 = metal::pow(scattered * (metal::float3(1.0) - kept_2), metal::float3(1.5)) * metal::mix(metal::float3(1.0), metal::sqrt(scattered * kept_2), metal::clamp(metal::pow(1.0 - sun_3.y, 5.0), 0.0, 1.0));
    metal::float3 light_4 = (((glow_1 + (0.1 * kept_2)) * 0.04) + NIGHT) + (metal::min(bright * kept_2, metal::float3(80.0)) * ((760.0 * disc) * metal::clamp((along_1 - 0.99995667) * 50000.0, 0.0, 1.0)));
    if (d_1.y > 0.0) {
        metal::float3 _e165 = clouds(d_1, along_1, kept_2, glow_1, light_4, view);
        return _e165;
    }
    return light_4;
}

metal::float3 past_fog(
    metal::float3 light_2,
    float far,
    constant View& view
) {
    uint _e4 = view.fog;
    if (_e4 == 0u) {
        return light_2;
    }
    float _e10 = view.mist.w;
    float thick_1 = _e10 * far;
    metal::float4 _e14 = view.mist;
    float _e24 = view.mist.w;
    float _e28 = view.limits.x;
    uint _e32 = view.fog;
    return metal::mix(light_2, _e14.xyz, (_e32 == 1u) ? metal::smoothstep(_e24, _e28, far) : (1.0 - metal::exp(-(thick_1) * thick_1)));
}

metal::uint2 sheet_at(
    uint page
) {
    return metal::uint2(naga_mod(page, SHEET), naga_div(page, SHEET)) * WIDE;
}

Sun the_sun(
    constant View& view
) {
    metal::float4 _e2 = view.sun;
    metal::float3 toward = metal::normalize(_e2.xyz);
    metal::float3 side = (metal::abs(toward.y) > 0.9) ? metal::float3(1.0, 0.0, 0.0) : metal::float3(0.0, 1.0, 0.0);
    metal::float3 right_3 = metal::normalize(metal::cross(side, toward));
    return Sun {right_3, metal::cross(toward, right_3), toward};
}

metal::float3 from_sun(
    Sun sun,
    metal::float3 p_3
) {
    return metal::float3(metal::dot(sun.right, p_3), metal::dot(sun.up, p_3), metal::dot(sun.toward, p_3));
}

float texel_of(
    uint level
) {
    return 0.00048828125 * static_cast<float>(1u << level);
}

metal::int2 naga_f2i32(metal::float2 value) {
    return static_cast<metal::int2>(metal::clamp(value, -2147483600.0, 2147483500.0));
}

metal::int2 corner_page(
    Sun sun_1,
    uint level_1,
    constant View& view
) {
    metal::float3 _e4 = view.eye;
    metal::float3 _e5 = from_sun(sun_1, _e4);
    metal::float2 eye_3 = _e5.xy;
    float _e8 = texel_of(level_1);
    return as_type<metal::int2>(as_type<metal::uint2>(naga_f2i32(metal::floor(eye_3 / metal::float2(120.0 * _e8)))) - as_type<metal::uint2>(metal::int2(32)));
}

uint word_of(
    uint level_2,
    metal::uint2 page_1
) {
    return ((level_2 * BITS) + (page_1.y * 2u)) + (page_1.x >> 5u);
}

uint bit_of(
    metal::uint2 page_2
) {
    return 1u << (page_2.x & 31u);
}

uint entry_of(
    uint level_3,
    metal::uint2 page_3
) {
    return (((level_3 * ACROSS) + page_3.y) * ACROSS) + page_3.x;
}

metal::float3 spot_at(
    metal::float2 pixel_1,
    float depth,
    constant View& view
) {
    metal::float3 _e4 = view.eye;
    metal::float3 _e5 = way_of(pixel_1, view);
    float _e8 = view.near;
    return _e4 + (_e5 * (_e8 / depth));
}

uint naga_f2u32(float value) {
    return static_cast<uint>(metal::clamp(value, 0.0, 4294967000.0));
}

uint level_at(
    float depth_1,
    float coarser,
    constant View& view
) {
    float _e6 = view.clip[0].y;
    float _e11 = view.clip[1].y;
    float _e16 = view.clip[2].y;
    float tall = metal::length(metal::float3(_e6, _e11, _e16));
    float _e21 = view.near;
    uint _e28 = view.size.y;
    float pixel_9 = (2.0 * _e21) / ((depth_1 * tall) * static_cast<float>(_e28));
    return naga_f2u32(metal::clamp(metal::floor(metal::log2(pixel_9 / 0.00048828125) + coarser), 0.0, 11.0));
}

uint lamp_word(
    uint at_3,
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e8 = lamps[metal::min(unsigned(at_3 >> 2u), (_buffer_sizes.size4 - 0 - 16) / 16)][metal::min(unsigned(at_3 & 3u), 3u)];
    return _e8;
}

uint lamp_room(
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e1 = lamp_word(0u, lamps, _buffer_sizes);
    return _e1;
}

uint lamp_count(
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    if (false) {
        return 0u;
    }
    uint _e5 = lamp_word(1u, lamps, _buffer_sizes);
    return _e5;
}

metal::uint4 lamp_four(
    uint at_4,
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    metal::uint4 _e5 = lamps[metal::min(unsigned(at_4 >> 2u), (_buffer_sizes.size4 - 0 - 16) / 16)];
    return _e5;
}

Lamp lamp_of(
    uint k_2,
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint at_21 = 16u + (16u * k_2);
    metal::uint4 _e5 = lamp_four(at_21, lamps, _buffer_sizes);
    metal::float4 place_3 = as_type<metal::float4>(_e5);
    metal::uint4 _e9 = lamp_four(at_21 + 4u, lamps, _buffer_sizes);
    metal::float4 light_5 = as_type<metal::float4>(_e9);
    metal::uint4 _e13 = lamp_four(at_21 + 8u, lamps, _buffer_sizes);
    metal::float4 along_2 = as_type<metal::float4>(_e13);
    metal::uint4 _e17 = lamp_four(at_21 + 12u, lamps, _buffer_sizes);
    return Lamp {place_3.xyz, place_3.w, light_5.xyz, light_5.w, along_2.xyz, along_2.w, as_type<float>(_e17.x), as_type<float>(_e17.y), _e17.z, 0u};
}

uint part_at(
    uint part,
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e3 = lamp_room(lamps, _buffer_sizes);
    uint _e6 = lamp_room(lamps, _buffer_sizes);
    return (16u + (16u * _e3)) + (part * naga_div(_e6, 32u));
}

uint block_of(
    uint k_3,
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e2 = lamp_room(lamps, _buffer_sizes);
    return (16u + (_e2 * 124u)) + (k_3 * BLOCK);
}

bool looks_for_all(
    constant View& view
) {
    uint _e2 = view.flags;
    return (_e2 & 368u) != 96u;
}

uint side_of_block(
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e1 = lamp_word(2u, lamps, _buffer_sizes);
    return _e1;
}

uint guesses_at(
    metal::uint2 block,
    device type_18 const& lamps,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e2 = lamp_room(lamps, _buffer_sizes);
    uint _e8 = lamp_word(3u, lamps, _buffer_sizes);
    uint _e12 = lamp_room(lamps, _buffer_sizes);
    return (16u + (_e2 * 15688u)) + (((block.y * _e8) + block.x) * naga_div(_e12, 4u));
}

float told_as(
    uint which,
    float got
) {
    return as_type<float>(((naga_f2u32((got * 29.0) + 0.5) + 113u) << 23u) | (which << 13u));
}

uint lamp_row(
    uint face,
    uint level_4,
    uint y
) {
    return ((face * ROWS_OF_FACE) + ((level_4 > 5u) ? (57u + level_4) : (64u - (64u >> level_4)))) + y;
}

uint pages_of_lamp(
    uint level_5
) {
    return metal::max(32u >> level_5, 1u);
}

float texels_of_lamp(
    uint level_6
) {
    return static_cast<float>(3840u >> level_6);
}

uint slice_of(
    float far_1
) {
    return naga_f2u32(metal::clamp(metal::log2(metal::max(far_1, 0.25) * 4.0) * 2.0, 0.0, 23.0));
}

uint part_of(
    metal::float2 pixel_2,
    float deep,
    constant View& view
) {
    metal::uint2 _e4 = view.size;
    metal::uint2 at_22 = naga_f2u32(metal::clamp((pixel_2 / static_cast<metal::float2>(_e4)) * metal::float2(16.0, 9.0), metal::float2(0.0), metal::float2(15.0, 8.0)));
    float _e20 = view.near;
    uint _e22 = slice_of(_e20 / deep);
    return (((_e22 * 9u) + at_22.y) * 16u) + at_22.x;
}

float sent(
    Lamp lamp_1,
    metal::float3 to,
    float far_2
) {
    bool local = {};
    float share = 1.0;
    if (!((far_2 >= lamp_1.reach))) {
        local = far_2 <= 0.0;
    } else {
        local = true;
    }
    bool _e11 = local;
    if (_e11) {
        return 0.0;
    }
    float along_3 = -(metal::dot(to, lamp_1.along)) / far_2;
    if (along_3 <= lamp_1.cone) {
        return 0.0;
    }
    if (lamp_1.inner > lamp_1.cone) {
        float x_2 = metal::min((along_3 - lamp_1.cone) / (lamp_1.inner - lamp_1.cone), 1.0);
        share = (x_2 * x_2) * (3.0 - (2.0 * x_2));
    }
    float near = far_2 / lamp_1.reach;
    float end = 1.0 - (((near * near) * near) * near);
    float _e46 = share;
    return ((_e46 * end) * end) / metal::max(metal::pow(far_2, lamp_1.decay), 0.01);
}

uint face_of(
    metal::float3 way
) {
    bool local_1 = {};
    metal::float3 far_7 = metal::abs(way);
    if (far_7.x >= far_7.y) {
        local_1 = far_7.x >= far_7.z;
    } else {
        local_1 = false;
    }
    bool _e11 = local_1;
    if (_e11) {
        return (way.x > 0.0) ? 0u : 1u;
    }
    if (far_7.y >= far_7.z) {
        return (way.y > 0.0) ? 2u : 3u;
    }
    return (way.z > 0.0) ? 4u : 5u;
}

metal::float3 on_face(
    uint face_1,
    metal::float3 way_1
) {
    switch(face_1) {
        case 0u: {
            return metal::float3(way_1.z, way_1.y, way_1.x);
        }
        case 1u: {
            return metal::float3(way_1.y, way_1.z, -(way_1.x));
        }
        case 2u: {
            return metal::float3(way_1.x, way_1.z, way_1.y);
        }
        case 3u: {
            return metal::float3(way_1.z, way_1.x, -(way_1.y));
        }
        case 4u: {
            return metal::float3(way_1.y, way_1.x, way_1.z);
        }
        default: {
            return metal::float3(way_1.x, way_1.y, -(way_1.z));
        }
    }
}

uint level_of_lamp(
    float far_3,
    float pixel_3,
    float coarser_1
) {
    float _e6 = texels_of_lamp(0u);
    float finest = (2.0 * far_3) / _e6;
    return naga_f2u32(metal::clamp(metal::floor(metal::log2(pixel_3 / finest) + coarser_1), 0.0, 8.0));
}

float search_of_lamp(
    Lamp lamp_2,
    float far_4,
    uint first
) {
    float _e4 = texels_of_lamp(0u);
    return metal::clamp(metal::log2((_e4 * lamp_2.size) / (2.0 * far_4)), static_cast<float>(first), 8.0);
}

float pixel_at(
    float deep_1,
    constant View& view
) {
    float _e5 = view.clip[0].y;
    float _e10 = view.clip[1].y;
    float _e15 = view.clip[2].y;
    float tall_1 = metal::length(metal::float3(_e5, _e10, _e15));
    float _e20 = view.near;
    uint _e27 = view.size.y;
    return (2.0 * _e20) / ((deep_1 * tall_1) * static_cast<float>(_e27));
}

metal::float3 opened_out(
    uint told_2
) {
    metal::float2 p_6 = metal::unpack_snorm2x16_to_float(told_2);
    float z_4 = (1.0 - metal::abs(p_6.x)) - metal::abs(p_6.y);
    float over_1 = metal::max(-(z_4), 0.0);
    return metal::normalize(metal::float3(p_6 + metal::select(metal::float2(over_1), metal::float2(-(over_1)), p_6 >= metal::float2(0.0)), z_4));
}

Fall falling_from(
    metal::uint4 told_3,
    metal::float3 own,
    metal::float3 normal_2,
    metal::float3 mirror
) {
    metal::float3 light_6 = static_cast<metal::float3>(metal::uint3(told_3.z, told_3.z >> 9u, told_3.z >> 18u) & metal::uint3(511u)) * metal::exp2(static_cast<float>(told_3.z >> 27u) - 24.0);
    metal::float3 lean_3 = (static_cast<metal::float3>(metal::uint3(told_3.w, told_3.w >> 10u, told_3.w >> 20u) & metal::uint3(1023u)) - metal::float3(511.5)) / metal::float3(511.0);
    float same = metal::dot(normal_2, own);
    float out_3 = metal::dot(lean_3, own);
    return Fall {light_6 * metal::max((0.75 + (0.25 * same)) + (2.6666667 * (metal::dot(lean_3, normal_2) - (out_3 * same))), 0.0), light_6 * metal::max(1.0 + (2.6666667 * (metal::dot(lean_3, mirror) - (out_3 * metal::dot(mirror, own)))), 0.0)};
}

float pixel_wide(
    constant View& view
) {
    float _e4 = view.clip[0].y;
    float _e9 = view.clip[1].y;
    float _e14 = view.clip[2].y;
    float tall_2 = metal::length(metal::float3(_e4, _e9, _e14));
    uint _e20 = view.size.y;
    return 2.0 / (tall_2 * static_cast<float>(_e20));
}

float tile_wide(
    float far_5,
    constant View& view
) {
    float _e1 = pixel_wide(view);
    uint _e5 = view.tile;
    return (far_5 * _e1) * static_cast<float>(_e5);
}

Square square_of(
    uint held
) {
    return Square {static_cast<metal::float2>(metal::uint2((held & 15u) - 1u, (held >> 4u) & 15u)) * 144.0, held >> 8u};
}

metal::float2 on_sheet(
    Square square,
    metal::float2 at_5
) {
    return (square.corner + (metal::rint(at_5 * 256.0) / metal::float2(256.0))) / metal::float2(1024.0);
}

metal::float2 nook_of(
    uint k_4
) {
    switch(k_4) {
        case 0u: {
            return metal::float2(0.0, 0.0);
        }
        case 1u: {
            return metal::float2(80.0, 0.0);
        }
        case 2u: {
            return metal::float2(80.0, 48.0);
        }
        case 3u: {
            return metal::float2(112.0, 48.0);
        }
        case 4u: {
            return metal::float2(112.0, 72.0);
        }
        case 5u: {
            return metal::float2(80.0, 80.0);
        }
        default: {
            return metal::float2(98.0, 92.0);
        }
    }
}

Sides sides_of(
    uint told_4
) {
    metal::uint2 bits_2 = metal::uint2(told_4, told_4 >> 4u) & metal::uint2(15u);
    return Sides {bits_2, static_cast<metal::float2>(metal::uint2(1u) << bits_2), metal::uint2(told_4 >> 8u, told_4 >> 10u) & metal::uint2(3u)};
}

bool wears(
    uint told_5
) {
    return (told_5 >> 16u) != 0u;
}

bool is_dressed(
    uint told_6
) {
    bool local_2 = {};
    if (PICTURES) {
        bool _e4 = wears(told_6);
        local_2 = _e4;
    } else {
        local_2 = false;
    }
    bool _e6 = local_2;
    return _e6;
}

uint large_levels(
    Sides sides
) {
    uint most_1 = metal::max(sides.bits.x, sides.bits.y);
    return most_1 - metal::min(most_1, SMALL_LEVEL);
}

Inside inside(
    metal::float2 at_6,
    metal::uint2 beyond
) {
    metal::float2 again_1 = at_6 - metal::floor(at_6);
    metal::float2 half_1 = (0.5 * at_6) - metal::floor(0.5 * at_6);
    metal::float2 mirrored_2 = metal::float2(1.0) - metal::abs((2.0 * half_1) - metal::float2(1.0));
    metal::bool2 is_mirrored_1 = beyond == metal::uint2(1u);
    metal::bool2 is_last = beyond == metal::uint2(2u);
    return Inside {metal::select(metal::select(again_1, mirrored_2, is_mirrored_1), metal::clamp(at_6, metal::float2(0.0), metal::float2(1.0)), is_last), metal::select(metal::float2(1.0), metal::float2(-1.0), is_mirrored_1 & (half_1 > metal::float2(0.5)))};
}

uint level_wanted(
    Sides sides_1,
    metal::float2 right,
    metal::float2 down,
    constant View& view
) {
    float _e6 = view.limits.y;
    metal::float2 a_2 = (_e6 * right) * sides_1.size;
    float _e13 = view.limits.y;
    metal::float2 b_4 = (_e13 * down) * sides_1.size;
    float long_1 = metal::sqrt(metal::max(metal::dot(a_2, a_2), metal::dot(b_4, b_4)));
    float narrow = metal::abs((a_2.x * b_4.y) - (a_2.y * b_4.x)) / metal::max(long_1, 0.000000000001);
    float least_1 = metal::max(narrow, long_1 / 6.0);
    return naga_f2u32(metal::clamp(metal::floor(metal::log2(metal::max(least_1, 1.0))), 0.0, static_cast<float>(metal::max(sides_1.bits.x, sides_1.bits.y))));
}

uint leaf_of(
    Sides sides_2,
    uint level_7,
    metal::uint2 at_7
) {
    uint before = 0u;
    uint k_5 = 0u;
    uint2 loop_bound = uint2(4294967295u);
    bool loop_init = true;
    while(true) {
        if (metal::all(loop_bound == uint2(0u))) { break; }
        loop_bound -= uint2(loop_bound.y == 0u, 1u);
        if (!loop_init) {
            uint _e30 = k_5;
            k_5 = _e30 + 1u;
        }
        loop_init = false;
        uint _e7 = k_5;
        if (_e7 < level_7) {
        } else {
            break;
        }
        {
            uint _e11 = k_5;
            metal::int2 left = metal::max(as_type<metal::int2>(as_type<metal::uint2>(as_type<metal::int2>(as_type<metal::uint2>(static_cast<metal::int2>(sides_2.bits)) - as_type<metal::uint2>(metal::int2(static_cast<int>(_e11))))) - as_type<metal::uint2>(metal::int2(7))), metal::int2(0));
            uint _e21 = before;
            before = _e21 + (1u << static_cast<uint>(as_type<int>(as_type<uint>(left.x) + as_type<uint>(left.y))));
        }
    }
    metal::int2 left_1 = metal::max(as_type<metal::int2>(as_type<metal::uint2>(as_type<metal::int2>(as_type<metal::uint2>(static_cast<metal::int2>(sides_2.bits)) - as_type<metal::uint2>(metal::int2(static_cast<int>(level_7))))) - as_type<metal::uint2>(metal::int2(7))), metal::int2(0));
    uint _e43 = before;
    return (_e43 + (at_7.y << static_cast<uint>(left_1.x))) + at_7.x;
}

Spot spot_on(
    Sides sides_3,
    uint level_8,
    metal::float2 at_8
) {
    metal::float2 size = metal::max(sides_3.size * metal::exp2(-(static_cast<float>(level_8))), metal::float2(1.0));
    metal::float2 texel_3 = at_8 * size;
    uint _e12 = large_levels(sides_3);
    if (level_8 >= _e12) {
        uint most_2 = metal::max(sides_3.bits.x, sides_3.bits.y);
        uint _e21 = leaf_of(sides_3, _e12, metal::uint2(0u));
        metal::float2 _e25 = nook_of(SMALL_LEVEL - (most_2 - level_8));
        return Spot {_e21, {}, (_e25 + metal::float2(8.0)) + texel_3};
    }
    metal::float2 page_5 = metal::min(metal::floor(texel_3 / metal::float2(128.0)), metal::max(metal::ceil(size / metal::float2(128.0)) - metal::float2(1.0), metal::float2(0.0)));
    uint _e47 = leaf_of(sides_3, level_8, naga_f2u32(page_5));
    return Spot {_e47, {}, (texel_3 - (page_5 * 128.0)) + metal::float2(8.0)};
}

metal::float2 corner_laid(
    Drawn it_6,
    Mesh mesh_1,
    uint v_1,
    device type_7 const& words,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint at_23 = mesh_1.clusters + (16u * it_6.cluster);
    uint _e13 = words[metal::min(unsigned(at_23 + 7u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint first_4 = mesh_1.geometry + _e13;
    uint _e17 = words[metal::min(unsigned(first_4), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e23 = words[metal::min(unsigned(first_4 + 1u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    metal::int2 low_2 = metal::int2(as_type<int>(_e17), as_type<int>(_e23));
    uint _e26 = looks_of(it_6);
    uint look = _e26 + (2u * v_1);
    uint _e32 = words[metal::min(unsigned(look), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e39 = words[metal::min(unsigned(look + 1u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e49 = words[metal::min(unsigned(look + 1u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    metal::uint2 own_9 = metal::uint2((_e32 >> 22u) | ((_e39 & 127u) << 10u), (_e49 >> 7u) & 131071u);
    uint _e64 = words[metal::min(unsigned(at_23 + 14u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    return static_cast<metal::float2>(as_type<metal::int2>(as_type<metal::uint2>(low_2) + as_type<metal::uint2>(static_cast<metal::int2>(own_9)))) * (mesh_1.uv_step * static_cast<float>(1u << ((_e64 >> 21u) & 15u)));
}

metal::float2 beside_pixel(
    metal::uint2 pixel_4,
    constant View& view
) {
    metal::uint2 _e3 = view.size;
    metal::float2 step_2 = metal::float2(2.0) / static_cast<metal::float2>(_e3);
    uint _e13 = view.size.y;
    return metal::select(-(step_2), step_2, (metal::uint2(pixel_4.x, (_e13 - 1u) - pixel_4.y) & metal::uint2(1u)) == metal::uint2(0u));
}

Laid laid_at(
    metal::float3x2 corners,
    metal::float3 here,
    metal::float3 right_1,
    metal::float3 down_1,
    constant View& view
) {
    metal::uint2 _e6 = view.size;
    metal::uint2 _e10 = view.outer;
    metal::float2 finer = static_cast<metal::float2>(_e6) / static_cast<metal::float2>(_e10);
    return Laid {corners * here, (corners * (right_1 - here)) * finer.x, (corners * (down_1 - here)) * finer.y};
}

Look look_at(
    Square square_1,
    metal::float2 at_9,
    metal::texture2d_array<float, metal::access::sample> colors,
    metal::texture2d_array<float, metal::access::sample> leans,
    metal::texture2d_array<float, metal::access::sample> grains,
    metal::sampler levels
) {
    metal::float2 _e7 = on_sheet(square_1, metal::clamp(at_9, metal::float2(1.0), metal::float2(143.0)));
    metal::float4 _e12 = leans.sample(levels, _e7, square_1.layer, metal::level(0.0));
    metal::float2 n = (_e12.xy * 2.0) - metal::float2(1.0);
    metal::float4 _e23 = grains.sample(levels, _e7, square_1.layer, metal::level(0.0));
    metal::float2 grain = _e23.xy;
    metal::float3 way_4 = metal::float3(n, metal::sqrt(metal::max(1.0 - metal::dot(n, n), 0.0)));
    metal::float4 _e36 = colors.sample(levels, _e7, square_1.layer, metal::level(0.0));
    return Look {_e36, metal::float4(way_4 * (1.0 - (grain.y * grain.y)), grain.x)};
}

Dressed dressed(
    Matter plain,
    Laid laid,
    metal::uint2 pixel_5,
    constant View& view,
    device type_7 const& leaves,
    metal::texture2d_array<float, metal::access::sample> colors,
    metal::texture2d_array<float, metal::access::sample> leans,
    metal::texture2d_array<float, metal::access::sample> grains,
    metal::texture2d_array<float, metal::access::sample> hollows,
    metal::sampler levels,
    constant _mslBufferSizes& _buffer_sizes
) {
    Dressed out = {};
    uint level_9 = {};
    Spot spot = {};
    uint held_1 = {};
    bool local_3 = {};
    Look sum = Look {metal::float4(0.0), metal::float4(0.0)};
    uint many_1 = 1u;
    uint k_6 = 0u;
    uint k_7 = 0u;
    out = Dressed {plain, metal::float3(0.0, 0.0, 1.0), 1.0, 1.0};
    bool _e12 = is_dressed(plain.sides);
    if (!(_e12)) {
        Dressed _e14 = out;
        return _e14;
    }
    Sides _e16 = sides_of(plain.sides);
    Inside _e19 = inside(laid.at, _e16.beyond);
    uint _e20 = large_levels(_e16);
    uint _e23 = level_wanted(_e16, laid.right, laid.down, view);
    level_9 = _e23;
    uint _e25 = level_9;
    Spot _e27 = spot_on(_e16, _e25, _e19.at);
    spot = _e27;
    uint _e32 = spot.leaf;
    uint _e35 = leaves[metal::min(unsigned(plain.leaf + _e32), (_buffer_sizes.size5 - 0 - 4) / 4)];
    held_1 = _e35;
    uint2 loop_bound_1 = uint2(4294967295u);
    bool loop_init_1 = true;
    while(true) {
        if (metal::all(loop_bound_1 == uint2(0u))) { break; }
        loop_bound_1 -= uint2(loop_bound_1.y == 0u, 1u);
        if (!loop_init_1) {
            uint _e59 = level_9;
            level_9 = _e59 + 1u;
        }
        loop_init_1 = false;
        uint _e37 = held_1;
        if (_e37 == 0u) {
            uint _e42 = level_9;
            local_3 = _e42 < _e20;
        } else {
            local_3 = false;
        }
        bool _e45 = local_3;
        if (_e45) {
        } else {
            break;
        }
        {
            uint _e46 = level_9;
            Spot _e50 = spot_on(_e16, _e46 + 1u, _e19.at);
            spot = _e50;
            uint _e54 = spot.leaf;
            uint _e57 = leaves[metal::min(unsigned(plain.leaf + _e54), (_buffer_sizes.size5 - 0 - 4) / 4)];
            held_1 = _e57;
        }
    }
    uint _e61 = held_1;
    if (_e61 == 0u) {
        metal::float4 mean_2 = metal::unpack_unorm4x8_to_float(plain.mean);
        metal::float3 _e68 = out.matter.color;
        metal::float3 _e70 = decoded(mean_2.xyz);
        out.matter.color = _e68 * _e70;
        float _e74 = out.matter.metal_;
        out.matter.metal_ = _e74 * mean_2.w;
        Dressed _e77 = out;
        return _e77;
    }
    uint _e78 = held_1;
    Square _e79 = square_of(_e78);
    uint _e82 = level_9;
    metal::float2 texels = _e19.way * metal::max(_e16.size * metal::exp2(-(static_cast<float>(_e82))), metal::float2(1.0));
    metal::float2 dx = laid.right * texels;
    metal::float2 dy = laid.down * texels;
    metal::float2 longer = (metal::dot(dx, dx) >= metal::dot(dy, dy)) ? dx : dy;
    float long_2 = metal::max(metal::length(longer), 0.000000001);
    float narrow_1 = metal::abs((dx.x * dy.y) - (dx.y * dy.x)) / long_2;
    uint _e121 = view.flags;
    if ((_e121 & STEADY) != 0u) {
        many_1 = (long_2 > (3.0 * metal::max(narrow_1, 1.0))) ? 2u : LOOKS;
        metal::float2 _e134 = beside_pixel(pixel_5, view);
        metal::float2 goes = metal::sign(_e134) * metal::float2(1.0, -1.0);
        metal::float4 _e142 = view.aside;
        metal::float2 place_4 = metal::float2(0.5) - _e142.xy;
        uint2 loop_bound_2 = uint2(4294967295u);
        bool loop_init_2 = true;
        while(true) {
            if (metal::all(loop_bound_2 == uint2(0u))) { break; }
            loop_bound_2 -= uint2(loop_bound_2.y == 0u, 1u);
            if (!loop_init_2) {
                uint _e191 = k_6;
                k_6 = _e191 + 1u;
            }
            loop_init_2 = false;
            uint _e149 = k_6;
            uint _e150 = many_1;
            if (_e149 < _e150) {
            } else {
                break;
            }
            {
                uint _e152 = k_6;
                uint _e154 = many_1;
                uint _e161 = many_1;
                metal::float2 put_1 = metal::fract(place_4 + ((static_cast<float>(_e152) * metal::float2(1.0, static_cast<float>(_e154 - 1u))) / metal::float2(static_cast<float>(_e161)))) - place_4;
                metal::float2 _e169 = spot.at;
                Look _e180 = look_at(_e79, (_e169 + (dx * (goes.x * put_1.x))) + (dy * (goes.y * put_1.y)), colors, leans, grains, levels);
                metal::float4 _e182 = sum.color;
                metal::float4 _e186 = sum.bump;
                sum = Look {_e182 + _e180.color, _e186 + _e180.bump};
            }
        }
    } else {
        uint across_1 = naga_f2u32(metal::clamp(metal::ceil(narrow_1 / 0.9), 2.0, 4.0));
        uint along_4 = naga_f2u32(metal::clamp(metal::ceil(long_2 / 0.9), 2.0, 24.0));
        metal::float2 aside_1 = (narrow_1 * metal::float2(-(longer.y), longer.x)) / metal::float2(long_2);
        many_1 = across_1 * along_4;
        uint2 loop_bound_3 = uint2(4294967295u);
        bool loop_init_3 = true;
        while(true) {
            if (metal::all(loop_bound_3 == uint2(0u))) { break; }
            loop_bound_3 -= uint2(loop_bound_3.y == 0u, 1u);
            if (!loop_init_3) {
                uint _e254 = k_7;
                k_7 = _e254 + 1u;
            }
            loop_init_3 = false;
            uint _e217 = k_7;
            uint _e218 = many_1;
            if (_e217 < _e218) {
            } else {
                break;
            }
            {
                uint _e220 = k_7;
                uint _e222 = k_7;
                metal::float2 step_3 = ((static_cast<metal::float2>(metal::uint2(naga_mod(_e220, along_4), naga_div(_e222, along_4))) + metal::float2(0.5)) / static_cast<metal::float2>(metal::uint2(along_4, across_1))) - metal::float2(0.5);
                metal::float2 _e236 = spot.at;
                Look _e243 = look_at(_e79, (_e236 + (longer * step_3.x)) + (aside_1 * step_3.y), colors, leans, grains, levels);
                metal::float4 _e245 = sum.color;
                metal::float4 _e249 = sum.bump;
                sum = Look {_e245 + _e243.color, _e249 + _e243.bump};
            }
        }
    }
    metal::float4 _e257 = sum.color;
    uint _e258 = many_1;
    metal::float4 color = _e257 / metal::float4(static_cast<float>(_e258));
    metal::float4 _e263 = sum.bump;
    uint _e264 = many_1;
    metal::float4 bump = _e263 / metal::float4(static_cast<float>(_e264));
    metal::float3 _e270 = out.matter.color;
    out.matter.color = _e270 * color.xyz;
    float _e275 = out.matter.metal_;
    out.matter.metal_ = _e275 * color.w;
    float _e280 = out.matter.roughness;
    out.matter.roughness = _e280 * bump.w;
    out.agree = metal::min(metal::length(bump.xyz), 1.0);
    float _e291 = out.agree;
    out.lean = bump.xyz / metal::float3(metal::max(_e291, 0.000001));
    metal::float2 _e300 = spot.at;
    metal::float2 _e301 = on_sheet(_e79, _e300);
    metal::float4 _e304 = hollows.sample(levels, _e301, _e79.layer, metal::level(0.0));
    out.hollow = _e304.x;
    Dressed _e306 = out;
    return _e306;
}

metal::float3 leaning_so(
    metal::float3 normal_3,
    metal::float3 lean,
    metal::float3x3 ways,
    metal::float3x3 normals,
    metal::float3 part_1,
    bool mirrored
) {
    metal::float3 right_4 = metal::normalize(ways * part_1);
    metal::float3 up = metal::normalize(metal::float3x3(metal::cross(normals[0], ways[0]), metal::cross(normals[1], ways[1]), metal::cross(normals[2], ways[2])) * part_1);
    return metal::normalize(((right_4 * lean.x) + ((mirrored ? -(up) : up) * lean.y)) + (normal_3 * lean.z));
}

bool is_mirrored(
    metal::float3 normal_4,
    metal::float3 b,
    metal::float3 c,
    metal::float2 laid_b,
    metal::float2 laid_c
) {
    metal::float3 p_7 = metal::cross(c, normal_4);
    metal::float3 q = metal::cross(normal_4, b);
    return metal::dot(metal::cross(normal_4, (p_7 * laid_b.x) + (q * laid_c.x)), (p_7 * laid_b.y) + (q * laid_c.y)) > 0.0;
}

metal::float3 leaning(
    metal::float3 normal_5,
    metal::float3 lean_1,
    metal::float3 b_1,
    metal::float3 c_1,
    metal::float2 laid_b_1,
    metal::float2 laid_c_1
) {
    metal::float3 p_8 = metal::cross(c_1, normal_5);
    metal::float3 q_1 = metal::cross(normal_5, b_1);
    metal::float3 u_1 = (p_8 * laid_b_1.x) + (q_1 * laid_c_1.x);
    metal::float3 v_4 = (p_8 * laid_b_1.y) + (q_1 * laid_c_1.y);
    float long_3 = metal::max(metal::dot(u_1, u_1), metal::dot(v_4, v_4));
    if (long_3 == 0.0) {
        return normal_5;
    }
    float most_3 = 1.0 / metal::sqrt(long_3);
    return metal::normalize(((u_1 * (most_3 * lean_1.x)) - (v_4 * (most_3 * lean_1.y))) + (normal_5 * lean_1.z));
}

metal::uint4 front_four(
    uint at_10,
    device type_18 const& fronts,
    constant _mslBufferSizes& _buffer_sizes
) {
    metal::uint4 _e3 = fronts[metal::min(unsigned(at_10), (_buffer_sizes.size11 - 0 - 16) / 16)];
    return _e3;
}

metal::float3x4 front_of(
    uint thing,
    device type_18 const& fronts,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint at_24 = 3u * thing;
    metal::uint4 _e3 = front_four(at_24, fronts, _buffer_sizes);
    metal::uint4 _e7 = front_four(at_24 + 1u, fronts, _buffer_sizes);
    metal::uint4 _e11 = front_four(at_24 + 2u, fronts, _buffer_sizes);
    return metal::float3x4(as_type<metal::float4>(_e3), as_type<metal::float4>(_e7), as_type<metal::float4>(_e11));
}

uint borne_table(
    constant View& view
) {
    uint _e3 = view.things;
    return 3u * _e3;
}

uint borne_first(
    constant View& view,
    device type_22 const& drawn,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e0 = borne_table(view);
    return _e0 + naga_div((1 + (_buffer_sizes.size12 - 0 - 32) / 32) + 3u, 4u);
}

bool hangs(
    Drawn it_7,
    device type_8 const& things,
    constant _mslBufferSizes& _buffer_sizes
) {
    bool local_4 = {};
    bool local_5 = {};
    if (BENDS) {
        local_4 = (it_7.how & BENT) != 0u;
    } else {
        local_4 = false;
    }
    bool _e10 = local_4;
    if (_e10) {
        uint _e17 = things[metal::min(unsigned(it_7.thing), (_buffer_sizes.size2 - 0 - 112) / 112)].bones;
        local_5 = _e17 != 0u;
    } else {
        local_5 = false;
    }
    bool _e21 = local_5;
    return _e21;
}

uint borne_of(
    uint who,
    constant View& view,
    device type_18 const& fronts,
    device type_22 const& drawn,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e1 = borne_first(view, drawn, _buffer_sizes);
    uint _e3 = borne_table(view);
    metal::uint4 _e7 = front_four(_e3 + (who >> 2u), fronts, _buffer_sizes);
    return _e1 + (2u * _e7[metal::min(unsigned(who & 3u), 3u)]);
}

metal::float3 turned_out(
    uint code_1
) {
    metal::float2 p_9 = metal::unpack_snorm2x16_to_float(code_1);
    float z_5 = (1.0 - metal::abs(p_9.x)) - metal::abs(p_9.y);
    float over_2 = metal::max(-(z_5), 0.0);
    return metal::normalize(metal::float3(p_9 + metal::select(metal::float2(over_2), metal::float2(-(over_2)), p_9 >= metal::float2(0.0)), z_5));
}

Borne borne(
    uint first_1,
    uint vertex_1,
    device type_18 const& fronts,
    constant _mslBufferSizes& _buffer_sizes
) {
    metal::uint4 _e5 = front_four(first_1 + (2u * vertex_1), fronts, _buffer_sizes);
    metal::uint4 _e11 = front_four((first_1 + (2u * vertex_1)) + 1u, fronts, _buffer_sizes);
    metal::float3 _e17 = turned_out(_e5.w);
    metal::float3 _e19 = turned_out(_e11.w);
    return Borne {as_type<metal::float3>(_e5.xyz), as_type<metal::float3>(_e11.xyz), _e17, _e19};
}

metal::float3 way_laid(
    Drawn it_8,
    uint v_2,
    device type_7 const& words,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint _e2 = looks_of(it_8);
    uint _e8 = words[metal::min(unsigned(_e2 + (2u * v_2)), (_buffer_sizes.size1 - 0 - 4) / 4)];
    metal::float3 _e9 = unfolded(_e8);
    metal::float3 side_1 = metal::normalize((metal::abs(_e9.x) < 0.5) ? metal::float3(0.0, -(_e9.z), _e9.y) : metal::float3(-(_e9.y), _e9.x, 0.0));
    uint _e29 = vertices_of(it_8.how);
    uint _e36 = words[metal::min(unsigned((_e2 + (2u * _e29)) + (v_2 >> 1u)), (_buffer_sizes.size1 - 0 - 4) / 4)];
    float turn_1 = static_cast<float>((_e36 >> (16u * (v_2 & 1u))) & 65535u) * 0.0000958738;
    return (side_1 * metal::cos(turn_1)) + (metal::cross(_e9, side_1) * metal::sin(turn_1));
}

metal::float3 chance(
    uint k_8
) {
    uint h = (k_8 ^ (k_8 >> 15u)) * 2654435761u;
    return static_cast<metal::float3>(metal::uint3(h, h >> 8u, h >> 16u) & metal::uint3(255u)) / metal::float3(255.0);
}

Corner corner_told(
    Drawn it_9,
    uint borne_at,
    float step_1,
    metal::float3x4 rows_3,
    metal::float3x4 front,
    metal::float3x3 across,
    uint first_2,
    uint looks,
    uint v_3,
    device type_7 const& words,
    device type_18 const& fronts,
    constant _mslBufferSizes& _buffer_sizes
) {
    Borne at_11 = Borne {metal::float3(0.0), metal::float3(0.0), metal::float3(0.0), metal::float3(0.0)};
    uint look_1 = first_2 + (v_3 * looks);
    uint _e13 = words[metal::min(unsigned(look_1), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint _e20 = words[metal::min(unsigned(look_1 + 1u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    uint agree_4 = ((looks == 2u) ? (_e20 >> 24u) : (_e13 >> 22u)) & 255u;
    if (borne_at != NOT_BORNE) {
        Borne _e40 = borne(borne_at, v_3, fronts, _buffer_sizes);
        at_11 = _e40;
    } else {
        metal::float3 _e41 = place_of(it_9, v_3, words, _buffer_sizes);
        uint _e44 = words[metal::min(unsigned(look_1), (_buffer_sizes.size1 - 0 - 4) / 4)];
        metal::float3 _e45 = unfolded(_e44);
        at_11 = Borne {_e41, _e41, _e45, metal::float3(0.0)};
    }
    metal::float3 _e50 = at_11.spot;
    metal::float3 own_10 = _e50 * step_1;
    metal::float3 _e53 = at_11.spot;
    metal::float3 _e57 = put(rows_3, own_10);
    metal::float3 _e59 = at_11.out;
    metal::float3 _e66 = at_11.was;
    metal::float3 _e69 = at_11.way;
    return Corner {metal::float4(_e53, 1.0) * front, _e57, metal::normalize(across * _e59), static_cast<float>(agree_4) / 255.0, own_10, _e66 * step_1, _e69};
}

metal::float3 shares(
    Face face_2,
    metal::float2 at_12
) {
    metal::float2 a_3 = face_2.clip[0].xy - (at_12 * face_2.clip[0].z);
    metal::float2 b_5 = face_2.clip[1].xy - (at_12 * face_2.clip[1].z);
    metal::float2 c_4 = face_2.clip[2].xy - (at_12 * face_2.clip[2].z);
    metal::float3 part_5 = metal::float3((b_5.x * c_4.y) - (b_5.y * c_4.x), (c_4.x * a_3.y) - (c_4.y * a_3.x), (a_3.x * b_5.y) - (a_3.y * b_5.x));
    return part_5 / metal::float3((part_5.x + part_5.y) + part_5.z);
}

metal::float3 normal_at(
    Face face_3,
    metal::float3 part_2
) {
    metal::float3 share_4 = part_2 * face_3.agree;
    return metal::normalize(((face_3.normal[0] * share_4.x) + (face_3.normal[1] * share_4.y)) + (face_3.normal[2] * share_4.z));
}

Own own_of(
    metal::float3x3 world,
    metal::float3 point,
    metal::float3 share_1,
    float rough
) {
    metal::float3 b_6 = world[1] - world[0];
    metal::float3 c_5 = world[2] - world[0];
    metal::float3 out_4 = metal::cross(b_6, c_5);
    metal::float3 wide_1 = metal::float3(metal::length(out_4)) / metal::float3(metal::length(c_5 - b_6), metal::length(c_5), metal::length(b_6));
    metal::float3 far_8 = metal::max(share_1, metal::float3(0.0)) * wide_1;
    float whole = metal::max(metal::distance(world[0], point), metal::max(metal::distance(world[1], point), metal::distance(world[2], point)));
    return Own {world, point, metal::normalize(out_4), rough + (0.000001 * whole), metal::min(wide_1.x, metal::min(wide_1.y, wide_1.z)), metal::min(far_8.x, metal::min(far_8.y, far_8.z))};
}

metal::float3x3 more_of(
    metal::float3x3 world_1
) {
    metal::float3 b_7 = world_1[1] - world_1[0];
    metal::float3 c_6 = world_1[2] - world_1[0];
    metal::float3 out_5 = metal::cross(b_7, c_6);
    metal::float3 part_6 = out_5 / metal::float3(metal::dot(out_5, out_5));
    return metal::float3x3(metal::cross(part_6, c_6 - b_7), metal::cross(part_6, -(c_6)), metal::cross(part_6, b_7));
}

metal::float3 share_of(
    Own own_1,
    metal::float3x3 more
) {
    return metal::float3(1.0, 0.0, 0.0) + ((own_1.point - own_1.world[0]) * more);
}

float slack_of(
    float texel,
    float rough_1
) {
    return metal::min(1.5 * texel, ((2.0 * rough_1) + (0.01 * texel)) + 0.00002);
}

float least_of(
    float texel_1,
    float rough_2
) {
    return (rough_2 < (0.1 * texel_1)) ? 0.004 : 0.08;
}

Sixteen sixteen(
    uint page_4,
    metal::float2 first_3,
    bool lamp_3,
    metal::float2 part_3,
    float high_1,
    metal::float2 slope
) {
    metal::uint2 _e6 = sheet_at(page_4);
    return Sixteen {static_cast<metal::float2>(_e6) + first_3, lamp_3, {}, part_3, high_1 - metal::dot(slope, part_3 + metal::float2(1.0)), slope.x, slope.y};
}

metal::float4 right_of(
    uint k_9
) {
    return metal::float4(0.0, 1.0, 1.0, 0.0) + metal::float4(static_cast<float>(2u * (k_9 & 1u)));
}

metal::float4 down_of(
    uint k_10
) {
    return metal::float4(1.0, 1.0, 0.0, 0.0) + metal::float4(static_cast<float>(2u * (k_10 >> 1u)));
}

metal::float4 above_of(
    Sixteen it_10,
    uint k_11,
    metal::texture2d<uint, metal::access::sample> sheet,
    metal::sampler nearest
) {
    metal::float2 at_25 = it_10.middle + (2.0 * static_cast<metal::float2>(metal::uint2(k_11 & 1u, k_11 >> 1u)));
    metal::uint4 told_7 = sheet.gather(nearest, at_25 / static_cast<metal::float2>(metal::uint2(sheet.get_width(), sheet.get_height())));
    metal::float4 high_3 = it_10.lamp ? as_type<metal::float4>(told_7) : (static_cast<metal::float4>(as_type<metal::int4>(told_7 ^ metal::uint4(2147483648u))) / metal::float4(131072.0));
    metal::float4 _e32 = right_of(k_11);
    metal::float4 _e37 = down_of(k_11);
    return high_3 - ((metal::float4(it_10.high) + (it_10.right * _e32)) + (it_10.down * _e37));
}

metal::float4 weight_of(
    Sixteen it_11,
    uint k_12
) {
    metal::float2 x_3 = ((k_12 & 1u) != 0u) ? metal::float2(1.0, it_11.part.x) : metal::float2(1.0 - it_11.part.x, 1.0);
    metal::float2 y_3 = ((k_12 >> 1u) != 0u) ? metal::float2(1.0, it_11.part.y) : metal::float2(1.0 - it_11.part.y, 1.0);
    return (x_3.xyyx * y_3.yyxx) / metal::float4(9.0);
}

metal::float3 weighed(
    metal::float4 above,
    metal::float4 weight,
    metal::float4 slack
) {
    metal::float4 dark = metal::select(metal::float4(0.0), weight, above > slack);
    return metal::float3(metal::dot(weight - dark, metal::float4(1.0)), metal::dot(dark, metal::float4(1.0)), metal::dot(dark, above));
}

metal::float3 all_of(
    Sixteen it_12,
    metal::float4x4 above_1,
    float slack_1
) {
    metal::float4 _e5 = weight_of(it_12, 0u);
    metal::float3 _e7 = weighed(above_1[0], _e5, metal::float4(slack_1));
    metal::float4 _e10 = weight_of(it_12, 1u);
    metal::float3 _e12 = weighed(above_1[1], _e10, metal::float4(slack_1));
    metal::float4 _e16 = weight_of(it_12, 2u);
    metal::float3 _e18 = weighed(above_1[2], _e16, metal::float4(slack_1));
    metal::float4 _e22 = weight_of(it_12, 3u);
    metal::float3 _e24 = weighed(above_1[3], _e22, metal::float4(slack_1));
    return ((_e7 + _e12) + _e18) + _e24;
}

bool are_all_under(
    metal::float4x4 above_2,
    float slack_2
) {
    return metal::all(metal::max(metal::max(above_2[0], above_2[1]), metal::max(above_2[2], above_2[3])) <= metal::float4(slack_2));
}

Reach reach_of(
    metal::float3 here_1,
    metal::float3 right_2,
    metal::float3 down_2,
    metal::float2 part_4
) {
    return Reach {(here_1 - (right_2 * (1.0 + part_4.x))) - (down_2 * (1.0 + part_4.y)), right_2, down_2};
}

metal::uint4 bits_of(
    uint k_13
) {
    return metal::uint4(16u, 32u, 2u, 1u) << metal::uint4((2u * (k_13 & 1u)) + (8u * (k_13 >> 1u)));
}

uint naga_dot_uint4(metal::uint4 a, metal::uint4 b) {
    return ( + a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
}

metal::uint3 marks_of(
    metal::float4 above_3,
    Reach own_2,
    float exact,
    uint k_14
) {
    metal::float4 _e4 = right_of(k_14);
    metal::float4 _e5 = down_of(k_14);
    metal::float4 least_2 = metal::min((metal::float4(own_2.first.x) + (own_2.right.x * _e4)) + (own_2.down.x * _e5), metal::min((metal::float4(own_2.first.y) + (own_2.right.y * _e4)) + (own_2.down.y * _e5), (metal::float4(own_2.first.z) + (own_2.right.z * _e4)) + (own_2.down.z * _e5)));
    metal::uint4 _e41 = bits_of(k_14);
    metal::uint4 none = metal::uint4(0u);
    metal::uint4 one_1 = metal::uint4(1u);
    return metal::uint3(naga_dot_uint4(metal::select(none, _e41, least_2 >= metal::float4(0.0)), one_1), naga_dot_uint4(metal::select(none, _e41, above_3 <= metal::float4(exact)), one_1), naga_dot_uint4(metal::select(none, _e41, metal::abs(above_3) <= metal::float4(exact)), one_1));
}

metal::float3 some_of(
    metal::float4 above_4,
    Sixteen it_13,
    uint k_15,
    uint counts,
    uint loose,
    float exact_1,
    float slack_3
) {
    metal::uint4 _e7 = bits_of(k_15);
    metal::float4 _e10 = weight_of(it_13, k_15);
    metal::float3 _e25 = weighed(above_4, metal::select(metal::float4(0.0), _e10, (metal::uint4(counts) & _e7) != metal::uint4(0u)), metal::select(metal::float4(exact_1), metal::float4(slack_3), (metal::uint4(loose) & _e7) != metal::uint4(0u)));
    return _e25;
}

metal::float3 beside_an_edge(
    Sixteen it_14,
    metal::float4x4 above_5,
    Reach own_3,
    bool grazed,
    float exact_2,
    float slack_4
) {
    bool local_6 = {};
    bool local_7 = {};
    metal::float4 a_4 = above_5[0];
    metal::float4 b_8 = above_5[1];
    metal::float4 c_7 = above_5[2];
    metal::float4 d_3 = above_5[3];
    metal::uint3 _e11 = marks_of(a_4, own_3, exact_2, 0u);
    metal::uint3 _e13 = marks_of(b_8, own_3, exact_2, 1u);
    metal::uint3 _e16 = marks_of(c_7, own_3, exact_2, 2u);
    metal::uint3 _e19 = marks_of(d_3, own_3, exact_2, 3u);
    metal::uint3 marks = ((_e11 | _e13) | _e16) | _e19;
    if (!(((marks.x & marks.y) != 0u))) {
        if (marks.x == 0u) {
            local_7 = !(grazed);
        } else {
            local_7 = false;
        }
        bool _e36 = local_7;
        local_6 = _e36;
    } else {
        local_6 = true;
    }
    bool lit_1 = local_6;
    uint others = marks.z & ~(marks.x);
    uint pairs = (others & (others >> 1u)) & 30583u;
    uint counts_1 = lit_1 ? 65535u : (marks.x | (((pairs & (pairs >> 4u)) != 0u) ? others : 0u));
    uint loose_1 = lit_1 ? ~(marks.x) : 0u;
    metal::float3 _e64 = some_of(a_4, it_14, 0u, counts_1, loose_1, exact_2, slack_4);
    metal::float3 _e66 = some_of(b_8, it_14, 1u, counts_1, loose_1, exact_2, slack_4);
    metal::float3 _e69 = some_of(c_7, it_14, 2u, counts_1, loose_1, exact_2, slack_4);
    metal::float3 _e72 = some_of(d_3, it_14, 3u, counts_1, loose_1, exact_2, slack_4);
    return ((_e64 + _e66) + _e69) + _e72;
}

bool is_edged(
    Own own_4,
    float texel_2,
    float steep
) {
    bool local_8 = {};
    if (own_4.narrow >= (8.0 * texel_2)) {
        local_8 = own_4.edge < ((2.83 * texel_2) * steep);
    } else {
        local_8 = false;
    }
    bool _e15 = local_8;
    return _e15;
}

metal::float4 looked_at(
    Sun sun_2,
    uint level_10,
    Spot_1 spot_1,
    Own own_5,
    constant View& view,
    device Book const& book,
    metal::texture2d<uint, metal::access::sample> sheet,
    metal::sampler nearest
) {
    bool local_9 = {};
    bool local_10 = {};
    bool local_11 = {};
    float _e4 = texel_of(level_10);
    metal::float2 at_26 = spot_1.at / metal::float2(_e4);
    metal::float2 whole_1 = metal::floor(at_26 / metal::float2(120.0));
    metal::int2 _e13 = corner_page(sun_2, level_10, view);
    metal::int2 page_6 = as_type<metal::int2>(as_type<metal::uint2>(naga_f2i32(whole_1)) - as_type<metal::uint2>(_e13));
    if (!(metal::any(page_6 < metal::int2(0)))) {
        local_9 = metal::any(page_6 >= metal::int2(64));
    } else {
        local_9 = true;
    }
    bool _e27 = local_9;
    if (_e27) {
        return metal::float4(0.0);
    }
    uint _e33 = entry_of(level_10, static_cast<metal::uint2>(page_6));
    uint _e35 = book.held.inner[metal::min(unsigned(_e33), 49151u)];
    uint held_2 = _e35 & 65535u;
    if (held_2 == 0u) {
        return metal::float4(0.0);
    }
    metal::float2 place_5 = ((at_26 - (whole_1 * 120.0)) + metal::float2(4.0)) - metal::float2(0.5);
    metal::float2 first_5 = metal::floor(place_5);
    Sixteen _e59 = sixteen(held_2 - 1u, first_5, false, place_5 - first_5, spot_1.high, spot_1.slope * _e4);
    float _e61 = slack_of(_e4, own_5.rough);
    float exact_3 = _e61 * spot_1.steep;
    float slack_5 = (1.5 * _e4) * spot_1.steep;
    metal::float4 _e69 = above_of(_e59, 0u, sheet, nearest);
    metal::float4 _e71 = above_of(_e59, 1u, sheet, nearest);
    metal::float4 _e73 = above_of(_e59, 2u, sheet, nearest);
    metal::float4 _e75 = above_of(_e59, 3u, sheet, nearest);
    metal::float4x4 above_6 = metal::float4x4(_e69, _e71, _e73, _e75);
    bool _e78 = is_edged(own_5, _e4, spot_1.steep);
    bool _e79 = are_all_under(above_6, exact_3);
    if (_e79) {
        if (_e78) {
            local_11 = spot_1.steep > 12.5;
        } else {
            local_11 = false;
        }
        bool _e88 = local_11;
        local_10 = !(_e88);
    } else {
        local_10 = false;
    }
    bool _e91 = local_10;
    if (_e91) {
        return metal::float4(1.0, 0.0, 0.0, 1.0);
    }
    if (_e78) {
        metal::float3x3 _e98 = more_of(own_5.world);
        metal::float3 _e99 = share_of(own_5, _e98);
        Reach _e117 = reach_of(_e99, ((sun_2.right + (sun_2.toward * spot_1.slope.x)) * _e4) * _e98, ((sun_2.up + (sun_2.toward * spot_1.slope.y)) * _e4) * _e98, _e59.part);
        metal::float3 _e121 = beside_an_edge(_e59, above_6, _e117, spot_1.steep > 12.5, exact_3, slack_5);
        return metal::float4(_e121, 1.0);
    }
    metal::float3 _e129 = all_of(_e59, above_6, (own_5.narrow >= (8.0 * _e4)) ? exact_3 : slack_5);
    return metal::float4(_e129, 1.0);
}

float sunshine(
    metal::float2 pixel_6,
    float deep_2,
    Own own_6,
    constant View& view,
    device Book const& book,
    metal::texture2d<uint, metal::access::sample> sheet,
    metal::sampler nearest
) {
    uint level_11 = {};
    float soft = 0.0;
    bool local_12 = {};
    Sun _e3 = the_sun(view);
    metal::float3 _e5 = from_sun(_e3, own_6.across);
    if (_e5.z <= 0.0) {
        return 0.0;
    }
    float _e12 = book.coarser;
    uint _e13 = level_at(deep_2, _e12, view);
    level_11 = _e13;
    uint _e16 = level_11;
    float _e17 = texel_of(_e16);
    float _e19 = least_of(_e17, own_6.rough);
    float steep_1 = 1.0 / metal::max(_e5.z, _e19);
    metal::float2 slope_1 = -(_e5.xy) * steep_1;
    metal::float3 _e26 = spot_at(pixel_6, deep_2, view);
    metal::float3 _e27 = from_sun(_e3, _e26);
    metal::float2 here_2 = _e27.xy;
    metal::float3 _e30 = from_sun(_e3, own_6.point);
    Spot_1 spot_2 = Spot_1 {here_2, _e30.z + metal::dot(slope_1, here_2 - _e30.xy), {}, slope_1, steep_1};
    float _e42 = view.sun.w;
    if (_e42 > 0.0) {
        uint _e45 = level_11;
        metal::float4 _e50 = looked_at(_e3, metal::min(_e45 + SOFTER, 11u), spot_2, own_6, view, book, sheet, nearest);
        if (_e50.y > 0.0) {
            float _e57 = view.sun.w;
            float wide_2 = (_e57 * _e50.z) / _e50.y;
            uint _e62 = level_11;
            float _e63 = texel_of(_e62);
            soft = metal::clamp(metal::log2(metal::max(wide_2 / (2.0 * _e63), 1.0)), 0.0, 3.0);
        }
    }
    uint _e73 = level_11;
    float _e74 = soft;
    level_11 = _e73 + naga_f2u32(_e74);
    uint2 loop_bound_4 = uint2(4294967295u);
    bool loop_init_4 = true;
    while(true) {
        if (metal::all(loop_bound_4 == uint2(0u))) { break; }
        loop_bound_4 -= uint2(loop_bound_4.y == 0u, 1u);
        if (!loop_init_4) {
            uint _e113 = level_11;
            level_11 = _e113 + 1u;
        }
        loop_init_4 = false;
        uint _e77 = level_11;
        if (_e77 < LEVELS) {
        } else {
            break;
        }
        {
            uint _e80 = level_11;
            metal::float4 _e81 = looked_at(_e3, _e80, spot_2, own_6, view, book, sheet, nearest);
            if (_e81.w == 0.0) {
                continue;
            }
            float _e85 = soft;
            float part_7 = metal::fract(_e85);
            if (!((part_7 == 0.0))) {
                uint _e92 = level_11;
                local_12 = (_e92 + 1u) >= LEVELS;
            } else {
                local_12 = true;
            }
            bool _e98 = local_12;
            if (_e98) {
                return _e81.x;
            }
            uint _e100 = level_11;
            metal::float4 _e103 = looked_at(_e3, _e100 + 1u, spot_2, own_6, view, book, sheet, nearest);
            return (_e103.w > 0.0) ? metal::mix(_e81.x, _e103.x, part_7) : _e81.x;
        }
    }
    return 1.0;
}

bool is_stirred(
    metal::float2 pixel_7,
    float deep_3,
    constant View& view,
    device Book const& book
) {
    bool local_13 = {};
    bool local_14 = {};
    Sun _e2 = the_sun(view);
    float _e5 = book.coarser;
    uint _e6 = level_at(deep_3, _e5, view);
    metal::float3 _e7 = spot_at(pixel_7, deep_3, view);
    metal::float3 _e8 = from_sun(_e2, _e7);
    metal::float2 at_27 = _e8.xy;
    float _e11 = texel_of(_e6);
    metal::int2 _e17 = corner_page(_e2, _e6, view);
    metal::int2 page_7 = as_type<metal::int2>(as_type<metal::uint2>(naga_f2i32(metal::floor(at_27 / metal::float2(120.0 * _e11)))) - as_type<metal::uint2>(_e17));
    uint _e21 = book.anew;
    if (!(((_e21 & 1u) != 0u))) {
        local_13 = metal::any(page_7 < metal::int2(0));
    } else {
        local_13 = true;
    }
    bool _e34 = local_13;
    if (!(_e34)) {
        local_14 = metal::any(page_7 >= metal::int2(64));
    } else {
        local_14 = true;
    }
    bool _e43 = local_14;
    if (_e43) {
        return true;
    }
    uint _e48 = word_of(_e6, static_cast<metal::uint2>(page_7));
    uint _e50 = book.busy.inner[metal::min(unsigned(_e48), 1535u)];
    uint _e52 = bit_of(static_cast<metal::uint2>(page_7));
    return (_e50 & _e52) != 0u;
}

metal::float4 looked_at_by(
    Nook nook,
    uint level_12,
    metal::float3 way_2,
    Own own_7,
    device type_18 const& lamps,
    metal::texture2d<uint, metal::access::sample> sheet,
    metal::sampler nearest,
    constant _mslBufferSizes& _buffer_sizes
) {
    bool local_15 = {};
    bool local_16 = {};
    float _e4 = texels_of_lamp(level_12);
    metal::float2 spot_3 = metal::clamp((((metal::float3(nook.at).xy / metal::float2(nook.at[2])) * 0.5) + metal::float2(0.5)) * _e4, metal::float2(0.0), metal::float2(_e4 - 0.01));
    uint _e27 = pages_of_lamp(level_12);
    metal::uint2 page_8 = metal::min(naga_f2u32(spot_3 / metal::float2(120.0)), metal::uint2(_e27 - 1u));
    uint _e33 = block_of(nook.lamp, lamps, _buffer_sizes);
    uint _e38 = lamp_row(nook.face, level_12, page_8.y);
    uint _e44 = lamp_word(((_e33 + HELD) + (_e38 * 32u)) + page_8.x, lamps, _buffer_sizes);
    uint held_3 = _e44 & 65535u;
    if (held_3 == 0u) {
        return metal::float4(0.0);
    }
    metal::float2 place_6 = ((spot_3 - static_cast<metal::float2>(page_8 * OWN)) + metal::float2(4.0)) - metal::float2(0.5);
    metal::float2 first_6 = metal::floor(place_6);
    Sixteen _e72 = sixteen(held_3 - 1u, first_6, true, place_6 - first_6, nook.near, (nook.plane * 2.0) / metal::float2(_e4));
    float texel_4 = (2.0 * nook.at[2]) / _e4;
    float _e82 = slack_of(texel_4, own_7.rough);
    float exact_4 = ((nook.near * nook.near) * _e82) * nook.steep;
    float slack_6 = (((nook.near * nook.near) * 1.5) * texel_4) * nook.steep;
    metal::float4 _e95 = above_of(_e72, 0u, sheet, nearest);
    metal::float4 _e97 = above_of(_e72, 1u, sheet, nearest);
    metal::float4 _e99 = above_of(_e72, 2u, sheet, nearest);
    metal::float4 _e101 = above_of(_e72, 3u, sheet, nearest);
    metal::float4x4 above_7 = metal::float4x4(_e95, _e97, _e99, _e101);
    bool _e104 = is_edged(own_7, texel_4, nook.steep);
    bool _e105 = are_all_under(above_7, exact_4);
    if (_e105) {
        if (_e104) {
            local_16 = nook.steep > 12.5;
        } else {
            local_16 = false;
        }
        bool _e114 = local_16;
        local_15 = !(_e114);
    } else {
        local_15 = false;
    }
    bool _e117 = local_15;
    if (_e117) {
        return metal::float4(1.0, 0.0, 0.0, 1.0);
    }
    if (_e104) {
        metal::float3x3 _e124 = more_of(own_7.world);
        metal::float3 _e125 = share_of(own_7, _e124);
        metal::float3 rest = _e125 - (way_2 * _e124);
        metal::float3 _e130 = on_face(nook.face, _e124[0]);
        metal::float2 a_5 = _e130.xy + (rest.x * nook.plane);
        metal::float3 _e138 = on_face(nook.face, _e124[1]);
        metal::float2 b_9 = _e138.xy + (rest.y * nook.plane);
        metal::float3 _e146 = on_face(nook.face, _e124[2]);
        metal::float2 c_8 = _e146.xy + (rest.z * nook.plane);
        Reach _e173 = reach_of(_e125 / metal::float3(nook.at[2]), (metal::float3(a_5.x, b_9.x, c_8.x) * 2.0) / metal::float3(_e4), (metal::float3(a_5.y, b_9.y, c_8.y) * 2.0) / metal::float3(_e4), _e72.part);
        metal::float3 _e177 = beside_an_edge(_e72, above_7, _e173, nook.steep > 12.5, exact_4, slack_6);
        return metal::float4(_e177, 1.0);
    }
    metal::float3 _e185 = all_of(_e72, above_7, (own_7.narrow >= (8.0 * texel_4)) ? exact_4 : slack_6);
    return metal::float4(_e185, 1.0);
}

float lamplight(
    uint k_16,
    Lamp lamp_4,
    metal::float3 way_3,
    Own own_8,
    float pixel_8,
    device type_18 const& lamps,
    device Book const& book,
    metal::texture2d<uint, metal::access::sample> sheet,
    metal::sampler nearest,
    constant _mslBufferSizes& _buffer_sizes
) {
    uint level_13 = {};
    float soft_1 = 0.0;
    bool local_17 = {};
    metal::float3 face_4 = own_8.across;
    uint _e6 = face_of(way_3);
    metal::float3 _e7 = on_face(_e6, way_3);
    metal::float3 _e8 = on_face(_e6, face_4);
    float far_9 = metal::length(way_3);
    float _e13 = book.lamps_coarser;
    uint _e14 = level_of_lamp(_e7.z, pixel_8, _e13);
    level_13 = _e14;
    metal::float3 point_1 = own_8.point - lamp_4.at;
    float straight = metal::dot(point_1, face_4);
    uint _e24 = level_13;
    float _e25 = texels_of_lamp(_e24);
    float _e28 = least_of((2.0 * _e7.z) / _e25, own_8.rough);
    float over_3 = -(metal::max(metal::abs(straight), _e28 * far_9)) * ((straight < 0.0) ? 1.0 : -1.0);
    metal::float3 plane = _e8 / metal::float3(over_3);
    metal::float3 _e40 = on_face(_e6, point_1);
    float near_1 = (1.0 / _e40.z) + metal::dot(plane.xy, (_e7.xy / metal::float2(_e7.z)) - (_e40.xy / metal::float2(_e40.z)));
    Nook nook_1 = Nook {k_16, _e6, {}, _e7, near_1, plane.xy, far_9 / metal::abs(over_3)};
    if (lamp_4.size > 0.0) {
        uint _e66 = level_13;
        float _e67 = search_of_lamp(lamp_4, _e7.z, _e66);
        uint last = metal::min(naga_f2u32(_e67) + 1u, 8u);
        metal::float4 _e74 = looked_at_by(nook_1, naga_f2u32(_e67), way_3, own_8, lamps, sheet, nearest, _buffer_sizes);
        metal::float4 _e75 = looked_at_by(nook_1, last, way_3, own_8, lamps, sheet, nearest, _buffer_sizes);
        metal::float4 around = metal::mix(_e74, _e75, metal::fract(_e67));
        if (around.y > 0.0) {
            float wide_3 = ((lamp_4.size * around.z) / around.y) * _e7.z;
            uint _e88 = level_13;
            float _e89 = texels_of_lamp(_e88);
            uint _e98 = level_13;
            soft_1 = metal::clamp(metal::log2(metal::max((wide_3 * _e89) / (4.0 * _e7.z), 1.0)), 0.0, _e67 - static_cast<float>(_e98));
        }
    }
    uint _e103 = level_13;
    float _e104 = soft_1;
    level_13 = _e103 + naga_f2u32(_e104);
    uint2 loop_bound_5 = uint2(4294967295u);
    bool loop_init_5 = true;
    while(true) {
        if (metal::all(loop_bound_5 == uint2(0u))) { break; }
        loop_bound_5 -= uint2(loop_bound_5.y == 0u, 1u);
        if (!loop_init_5) {
            uint _e143 = level_13;
            level_13 = _e143 + 1u;
        }
        loop_init_5 = false;
        uint _e107 = level_13;
        if (_e107 < STEPS_OF_LAMP) {
        } else {
            break;
        }
        {
            uint _e110 = level_13;
            metal::float4 _e111 = looked_at_by(nook_1, _e110, way_3, own_8, lamps, sheet, nearest, _buffer_sizes);
            if (_e111.w == 0.0) {
                continue;
            }
            float _e115 = soft_1;
            float part_8 = metal::fract(_e115);
            if (!((part_8 == 0.0))) {
                uint _e122 = level_13;
                local_17 = (_e122 + 1u) >= STEPS_OF_LAMP;
            } else {
                local_17 = true;
            }
            bool _e128 = local_17;
            if (_e128) {
                return _e111.x;
            }
            uint _e130 = level_13;
            metal::float4 _e133 = looked_at_by(nook_1, _e130 + 1u, way_3, own_8, lamps, sheet, nearest, _buffer_sizes);
            return (_e133.w > 0.0) ? metal::mix(_e111.x, _e133.x, part_8) : _e111.x;
        }
    }
    return 1.0;
}

Looked or_this(
    Looked before_1,
    uint which_1,
    metal::float3 light_3,
    float guess
) {
    float own_11 = metal::dot(light_3, metal::float3(0.2126, 0.7152, 0.0722)) * metal::max(2.0 * metal::sqrt(guess * (1.0 - guess)), 0.1);
    float all = before_1.all + own_11;
    float at_28 = before_1.chance * all;
    if (at_28 < own_11) {
        return Looked {all, which_1, own_11, guess, at_28 / own_11};
    }
    return Looked {all, before_1.which, before_1.own, before_1.guess, (at_28 - own_11) / metal::max(before_1.all, 0.000000000000000000000000000001)};
}

Brought brought(
    Lamp lamp_5,
    metal::float3 place,
    metal::float3 normal_6,
    metal::float3 eye_2,
    float agree_3
) {
    metal::float3 way_5 = lamp_5.at - place;
    float far_10 = metal::length(way_5);
    float _e8 = sent(lamp_5, way_5, far_10);
    if (_e8 <= 0.0) {
        return Brought {metal::float3(0.0), 0.0, way_5};
    }
    metal::float3 to_1 = way_5 / metal::float3(far_10);
    float _e17 = lit_by(normal_6, eye_2, to_1, agree_3);
    return Brought {(lamp_5.light * _e8) * _e17, _e17, to_1};
}

Around both(
    Around a,
    Around b_2
) {
    return Around {a.light + b_2.light, a.mirrored + b_2.mirrored, a.share + b_2.share};
}

Around told_by_tile(
    metal::int2 c_2,
    float share_2,
    metal::float3 place_1,
    metal::float3 normal_7,
    metal::float3 mirror_1,
    float wide,
    constant View& view,
    metal::texture2d<uint, metal::access::sample> known
) {
    bool local_18 = {};
    Around nobody = Around {metal::float3(0.0), metal::float3(0.0), 0.0};
    if (!(metal::any(c_2 < metal::int2(0)))) {
        metal::uint2 _e21 = view.tiles;
        local_18 = metal::any(c_2 >= static_cast<metal::int2>(_e21));
    } else {
        local_18 = true;
    }
    bool _e26 = local_18;
    if (_e26) {
        return nobody;
    }
    uint clamped_lod_e29 = metal::min(uint(0), known.get_num_mip_levels() - 1);
    metal::uint4 told_8 = known.read(metal::min(metal::uint2(c_2), metal::uint2(known.get_width(clamped_lod_e29), known.get_height(clamped_lod_e29)) - 1), clamped_lod_e29);
    if (told_8.w == 0u) {
        return nobody;
    }
    metal::float3 _e34 = opened_out(told_8.x);
    metal::float3 _e37 = view.eye;
    float off = metal::abs(metal::dot(_e34, place_1 - _e37) - as_type<float>(told_8.y)) / wide;
    float agree_5 = metal::max(metal::dot(_e34, normal_7), 0.0);
    float a2_ = agree_5 * agree_5;
    float a4_ = a2_ * a2_;
    float own_12 = ((share_2 + 0.001) * (metal::max(1.0 - off, 0.0) + 0.0001)) * ((a4_ * a4_) + 0.001);
    Fall _e63 = falling_from(told_8, _e34, normal_7, mirror_1);
    return Around {_e63.light * own_12, _e63.mirrored * own_12, own_12};
}

Around from_around(
    metal::float2 at_13,
    metal::float3 place_2,
    metal::float3 normal_8,
    metal::float3 mirror_2,
    metal::float3 otherwise,
    constant View& view,
    metal::texture2d<uint, metal::access::sample> known
) {
    Around sum_1 = Around {metal::float3(0.0), metal::float3(0.0), 0.0};
    uint _e7 = view.tile;
    metal::float2 t_1 = (at_13 / metal::float2(static_cast<float>(_e7))) - metal::float2(0.5);
    metal::float3 _e16 = view.eye;
    float _e18 = tile_wide(metal::distance(place_2, _e16), view);
    float wide_4 = 0.5 * _e18;
    uint _e30 = view.flags;
    if ((_e30 & STEADY) != 0u) {
        uint _e37 = view.count;
        metal::float2 c_9 = at_13 + metal::float2(5.588238 * static_cast<float>(naga_mod(_e37, 64u)));
        metal::float2 u_2 = metal::fract(52.982918 * metal::fract(metal::float2(metal::dot(c_9, metal::float2(0.06711056, 0.00583715)), metal::dot(c_9.yx + metal::float2(31.0), metal::float2(0.06711056, 0.00583715)))));
        Around _e66 = told_by_tile(naga_f2i32(metal::floor(t_1 + u_2)), 1.0, place_2, normal_8, mirror_2, wide_4, view, known);
        sum_1 = _e66;
    }
    float _e68 = sum_1.share;
    if (_e68 <= 0.25) {
        sum_1 = Around {metal::float3(0.0), metal::float3(0.0), 0.0};
        metal::int2 first_7 = naga_f2i32(metal::floor(t_1));
        metal::float2 part_9 = t_1 - metal::floor(t_1);
        Around _e88 = told_by_tile(first_7, (1.0 - part_9.x) * (1.0 - part_9.y), place_2, normal_8, mirror_2, wide_4, view, known);
        sum_1 = _e88;
        Around _e89 = sum_1;
        Around _e99 = told_by_tile(as_type<metal::int2>(as_type<metal::uint2>(first_7) + as_type<metal::uint2>(metal::int2(1, 0))), part_9.x * (1.0 - part_9.y), place_2, normal_8, mirror_2, wide_4, view, known);
        Around _e100 = both(_e89, _e99);
        sum_1 = _e100;
        Around _e101 = sum_1;
        Around _e111 = told_by_tile(as_type<metal::int2>(as_type<metal::uint2>(first_7) + as_type<metal::uint2>(metal::int2(0, 1))), (1.0 - part_9.x) * part_9.y, place_2, normal_8, mirror_2, wide_4, view, known);
        Around _e112 = both(_e101, _e111);
        sum_1 = _e112;
        Around _e113 = sum_1;
        Around _e121 = told_by_tile(as_type<metal::int2>(as_type<metal::uint2>(first_7) + as_type<metal::uint2>(metal::int2(1, 1))), part_9.x * part_9.y, place_2, normal_8, mirror_2, wide_4, view, known);
        Around _e122 = both(_e113, _e121);
        sum_1 = _e122;
    }
    float _e124 = sum_1.share;
    if (_e124 == 0.0) {
        return Around {otherwise, otherwise, 0.0};
    }
    metal::float3 _e130 = sum_1.light;
    float _e132 = sum_1.share;
    metal::float3 _e136 = sum_1.mirrored;
    float _e138 = sum_1.share;
    return Around {_e130 / metal::float3(_e132), _e136 / metal::float3(_e138), 1.0};
}

metal::float2 gone(
    metal::float2 at_14,
    metal::float4 before_2,
    constant View& view
) {
    if (before_2.w <= 0.0) {
        return metal::float2(4.0);
    }
    metal::float4 _e20 = view.aside;
    metal::uint2 _e24 = view.size;
    metal::float2 then = (((before_2.xy / metal::float2(before_2.w)) * metal::float2(0.5, -0.5)) + metal::float2(0.5)) - (_e20.zw / static_cast<metal::float2>(_e24));
    metal::float4 _e30 = view.aside;
    metal::uint2 _e35 = view.size;
    return ((at_14 - _e30.xy) / static_cast<metal::float2>(_e35)) - then;
}

metal::uint2 naga_div(metal::uint2 lhs, metal::uint2 rhs) {
    return lhs / metal::select(rhs, 1u, rhs == 0u);
}

Told shade_one(
    metal::float4 at_15,
    constant View& view,
    device type_7 const& words,
    device type_8 const& things,
    constant type_13& table,
    device type_18 const& lamps,
    device type_7 const& leaves,
    metal::texture2d_array<float, metal::access::sample> colors,
    metal::texture2d_array<float, metal::access::sample> leans,
    metal::texture2d_array<float, metal::access::sample> grains,
    metal::texture2d_array<float, metal::access::sample> hollows,
    metal::sampler levels,
    device type_18 const& fronts,
    device type_22 const& drawn,
    metal::texture2d<uint, metal::access::sample> seen,
    device type_24 const& matters,
    device Book const& book,
    metal::texture2d<uint, metal::access::sample> sheet,
    metal::sampler nearest,
    metal::depth2d<float, metal::access::sample> depth_2,
    metal::texture2d<uint, metal::access::sample> known,
    constant _mslBufferSizes& _buffer_sizes
) {
    bool local_19 = {};
    bool local_20 = {};
    bool local_21 = {};
    uint borne_at_1 = NOT_BORNE;
    metal::float3x3 normals_1 = {};
    bool local_22 = {};
    Dressed worn = {};
    metal::float3 normal_9 = {};
    bool local_23 = {};
    metal::float3x3 ways_1 = {};
    metal::float3 sky = {};
    metal::float3 mirrored_1 = metal::float3(0.0);
    metal::float2 lit = metal::float2(1.0, 0.0);
    bool local_24 = {};
    metal::float3 sum_2 = {};
    float found = 0.0;
    bool local_25 = {};
    Looked one = {};
    metal::float3 by_lamps = metal::float3(0.0);
    uint w = 0u;
    uint bits = {};
    bool local_26 = {};
    bool local_27 = {};
    float guess_1 = {};
    float got_1 = {};
    uint _e4 = view.show;
    uint show = SHOWS ? _e4 : 0u;
    uint clamped_lod_e11 = metal::min(uint(0), seen.get_num_mip_levels() - 1);
    metal::uint4 _e11 = seen.read(metal::min(metal::uint2(naga_f2u32(at_15.xy)), metal::uint2(seen.get_width(clamped_lod_e11), seen.get_height(clamped_lod_e11)) - 1), clamped_lod_e11);
    uint who_1 = _e11.x;
    if (who_1 == 4294967295u) {
        if (SORTED) {
            local_19 = PICTURES;
        } else {
            local_19 = false;
        }
        bool _e20 = local_19;
        if (_e20) {
            return Told {metal::float4(0.0), metal::float2(0.0), metal::float2(0.0)};
        }
        metal::float3 _e29 = way_of(at_15.xy, view);
        metal::float3 _e32 = sky_light(metal::normalize(_e29), 1.0, view);
        metal::float4 _e35 = view.behind;
        metal::float3 _e37 = decoded(_e35.xyz);
        metal::float4x4 _e46 = view.before;
        metal::float3 _e48 = way_of(at_15.xy, view);
        metal::float2 _e52 = gone(at_15.xy, _e46 * metal::float4(_e48, 0.0), view);
        return Told {metal::float4((show != 0u) ? _e37 : _e32, 1.0), _e52, metal::float2(1.0, 0.0)};
    }
    Drawn it_15 = drawn[metal::min(unsigned(who_1 >> 7u), (_buffer_sizes.size12 - 0 - 32) / 32)];
    uint _e66 = things[metal::min(unsigned(it_15.thing), (_buffer_sizes.size2 - 0 - 112) / 112)].mesh;
    Mesh _e67 = mesh_of(_e66, words, _buffer_sizes);
    uint _e73 = things[metal::min(unsigned(it_15.thing), (_buffer_sizes.size2 - 0 - 112) / 112)].matter;
    uint _e83 = words[metal::min(unsigned((_e67.clusters + (16u * it_15.cluster)) + 14u), (_buffer_sizes.size1 - 0 - 4) / 4)];
    Matter plain_1 = matters[metal::min(unsigned(_e73 + (_e83 & 65535u)), (_buffer_sizes.size14 - 0 - 48) / 48)];
    if (SORTED) {
        bool _e93 = wears(plain_1.sides);
        if (_e93) {
            local_21 = _e67.uv_step > 0.0;
        } else {
            local_21 = false;
        }
        bool _e100 = local_21;
        local_20 = _e100 != PICTURES;
    } else {
        local_20 = false;
    }
    bool _e104 = local_20;
    if (_e104) {
        return Told {metal::float4(0.0), metal::float2(0.0), metal::float2(0.0)};
        return Told {metal::float4(0.0), metal::float2(0.0), metal::float2(0.0)};
    }
    metal::float3x4 rows_4 = things[metal::min(unsigned(it_15.thing), (_buffer_sizes.size2 - 0 - 112) / 112)].now;
    metal::float3x4 _e125 = front_of(it_15.thing, fronts, _buffer_sizes);
    metal::float3x3 _e126 = across_of(rows_4);
    bool _e129 = hangs(it_15, things, _buffer_sizes);
    if (_e129) {
        uint _e132 = borne_of(who_1 >> 7u, view, fronts, drawn, _buffer_sizes);
        borne_at_1 = _e132;
    }
    uint looks_1 = (_e67.uv_step > 0.0) ? 2u : 1u;
    uint _e139 = looks_of(it_15);
    uint _e143 = corner_of(it_15, who_1 & 127u, 0u, words, _buffer_sizes);
    uint _e147 = corner_of(it_15, who_1 & 127u, 1u, words, _buffer_sizes);
    uint _e151 = corner_of(it_15, who_1 & 127u, 2u, words, _buffer_sizes);
    metal::uint3 v_5 = metal::uint3(_e143, _e147, _e151);
    uint _e153 = borne_at_1;
    Corner _e156 = corner_told(it_15, _e153, _e67.step, rows_4, _e125, _e126, _e139, looks_1, v_5.x, words, fronts, _buffer_sizes);
    uint _e157 = borne_at_1;
    Corner _e160 = corner_told(it_15, _e157, _e67.step, rows_4, _e125, _e126, _e139, looks_1, v_5.y, words, fronts, _buffer_sizes);
    uint _e161 = borne_at_1;
    Corner _e164 = corner_told(it_15, _e161, _e67.step, rows_4, _e125, _e126, _e139, looks_1, v_5.z, words, fronts, _buffer_sizes);
    normals_1 = metal::float3x3(_e156.normal, _e160.normal, _e164.normal);
    uint _e170 = borne_at_1;
    if (_e170 != NOT_BORNE) {
        uint _e176 = hanging(it_15, _e67);
        uint _e178 = words[metal::min(unsigned(_e176), (_buffer_sizes.size1 - 0 - 4) / 4)];
        local_22 = (_e178 >> 31u) != 0u;
    } else {
        local_22 = false;
    }
    bool _e184 = local_22;
    if (_e184) {
        metal::float3 flat = metal::normalize(metal::cross(_e160.world - _e156.world, _e164.world - _e156.world));
        normals_1 = metal::float3x3(flat, flat, flat);
    }
    metal::float3x3 _e202 = normals_1;
    Face face_5 = Face {metal::float3x3(_e156.clip, _e160.clip, _e164.clip), metal::float3x3(_e156.world, _e160.world, _e164.world), _e202, metal::float3(_e156.agree, _e160.agree, _e164.agree), metal::float3x3(_e156.was, _e160.was, _e164.was)};
    metal::uint2 _e214 = view.size;
    metal::float2 step_4 = metal::float2(2.0) / static_cast<metal::float2>(_e214);
    metal::float2 place_7 = (at_15.xy * metal::float2(step_4.x, -(step_4.y))) + metal::float2(-1.0, 1.0);
    metal::float3 _e229 = shares(face_5, place_7);
    metal::float3 point_2 = ((face_5.world[0] * _e229.x) + (face_5.world[1] * _e229.y)) + (face_5.world[2] * _e229.z);
    metal::float3 _e244 = normal_at(face_5, _e229);
    metal::float3 was = ((face_5.was[0] * _e229.x) + (face_5.was[1] * _e229.y)) + (face_5.was[2] * _e229.z);
    metal::float4x4 _e262 = view.before;
    metal::float3x4 _e267 = things[metal::min(unsigned(it_15.thing), (_buffer_sizes.size2 - 0 - 112) / 112)].before;
    metal::float3 _e268 = put(_e267, was);
    metal::float2 _e272 = gone(at_15.xy, _e262 * metal::float4(_e268, 1.0), view);
    metal::float3 _e275 = view.eye;
    metal::float3 eye_4 = metal::normalize(_e275 - point_2);
    float _e282 = view.clip[0].x;
    float _e287 = view.clip[1].x;
    float _e292 = view.clip[2].x;
    float _e299 = view.clip[0].y;
    float _e304 = view.clip[1].y;
    float _e309 = view.clip[2].y;
    float _e316 = view.clip[0].w;
    float _e321 = view.clip[1].w;
    float _e326 = view.clip[2].w;
    metal::float3x3 axes = metal::float3x3(metal::normalize(metal::float3(_e282, _e287, _e292)), metal::normalize(metal::float3(_e299, _e304, _e309)), metal::normalize(metal::float3(_e316, _e321, _e326)));
    metal::float2 _e332 = beside_pixel(naga_f2u32(at_15.xy), view);
    metal::float3 _e337 = shares(face_5, place_7 + metal::float2(_e332.x, 0.0));
    metal::float3 _e342 = shares(face_5, place_7 + metal::float2(0.0, _e332.y));
    metal::float3 _e343 = normal_at(face_5, _e337);
    metal::float3 right_5 = metal::abs((_e343 - _e244) * axes);
    metal::float3 _e347 = normal_at(face_5, _e342);
    metal::float3 up_1 = metal::abs((_e347 - _e244) * axes);
    metal::float3 turns = metal::max(right_5, up_1);
    worn = Dressed {plain_1, metal::float3(0.0, 0.0, 1.0), 1.0, 1.0};
    normal_9 = _e244;
    bool _e362 = is_dressed(plain_1.sides);
    if (_e362) {
        local_23 = looks_1 == 2u;
    } else {
        local_23 = false;
    }
    bool _e368 = local_23;
    if (_e368) {
        metal::float2 _e370 = corner_laid(it_15, _e67, v_5.x, words, _buffer_sizes);
        metal::float2 _e372 = corner_laid(it_15, _e67, v_5.y, words, _buffer_sizes);
        metal::float2 _e374 = corner_laid(it_15, _e67, v_5.z, words, _buffer_sizes);
        Laid _e376 = laid_at(metal::float3x2(_e370, _e372, _e374), _e229, _e337, _e342, view);
        Dressed _e379 = dressed(plain_1, _e376, naga_f2u32(at_15.xy), view, leaves, colors, leans, grains, hollows, levels, _buffer_sizes);
        worn = _e379;
        metal::float3 _e383 = turned(rows_4, _e160.own - _e156.own);
        metal::float3 _e387 = turned(rows_4, _e164.own - _e156.own);
        if ((it_15.how & LAID_SO) != 0u) {
            ways_1 = metal::float3x3(_e156.way, _e160.way, _e164.way);
            uint _e398 = borne_at_1;
            if (_e398 == NOT_BORNE) {
                metal::float3 _e402 = way_laid(it_15, v_5.x, words, _buffer_sizes);
                metal::float3 _e404 = way_laid(it_15, v_5.y, words, _buffer_sizes);
                metal::float3 _e406 = way_laid(it_15, v_5.z, words, _buffer_sizes);
                ways_1 = metal::float3x3(_e402, _e404, _e406);
            }
            metal::float3 _e409 = ways_1[0];
            metal::float3 _e410 = turned(rows_4, _e409);
            metal::float3 _e413 = ways_1[1];
            metal::float3 _e414 = turned(rows_4, _e413);
            metal::float3 _e417 = ways_1[2];
            metal::float3 _e418 = turned(rows_4, _e417);
            ways_1 = metal::float3x3(metal::normalize(_e410), metal::normalize(_e414), metal::normalize(_e418));
            metal::float3 _e422 = worn.lean;
            metal::float3x3 _e423 = ways_1;
            bool _e427 = is_mirrored(_e244, _e383, _e387, _e372 - _e370, _e374 - _e370);
            metal::float3 _e428 = leaning_so(_e244, _e422, _e423, face_5.normal, _e229, _e427);
            normal_9 = _e428;
        } else {
            metal::float3 _e430 = worn.lean;
            metal::float3 _e433 = leaning(_e244, _e430, _e383, _e387, _e372 - _e370, _e374 - _e370);
            normal_9 = _e433;
        }
    }
    float _e440 = worn.agree;
    float agree_6 = metal::clamp(metal::dot(face_5.agree, _e229), 0.0, 1.0) * _e440;
    Matter matter_1 = worn.matter;
    metal::float3 _e444 = normal_9;
    Surface _e450 = surface_of(matter_1, _e444, eye_4, metal::max(turns.x, metal::max(turns.y, turns.z)), agree_6, table);
    metal::float4 _e453 = view.below;
    metal::float4 _e457 = view.above;
    float _e462 = normal_9.y;
    sky = metal::mix(_e453.xyz, _e457.xyz, ((0.5 * agree_6) * _e462) + 0.5);
    uint _e473 = view.flags;
    if ((_e473 & BOUNCED) != 0u) {
        metal::float3 _e479 = normal_9;
        metal::float3 _e481 = normal_9;
        metal::float3 _e483 = sky;
        Around _e484 = from_around(at_15.xy, point_2, _e479, metal::reflect(-(eye_4), _e481), _e483, view, known);
        sky = _e484.light;
        mirrored_1 = _e484.mirrored;
    }
    float _e490 = off_by(_e67.step, _e67.rough);
    float _e495 = things[metal::min(unsigned(it_15.thing), (_buffer_sizes.size2 - 0 - 112) / 112)].scale;
    Own _e497 = own_of(face_5.world, point_2, _e229, _e490 * _e495);
    metal::float3 _e498 = normal_9;
    metal::float4 _e501 = view.sun;
    float _e503 = lit_by(_e498, eye_4, _e501.xyz, agree_6);
    if (_e503 > 0.0) {
        uint _e514 = view.flags;
        local_24 = (_e514 & BRIGHT) == 0u;
    } else {
        local_24 = false;
    }
    bool _e520 = local_24;
    if (_e520) {
        uint clamped_lod_e525 = metal::min(uint(0), depth_2.get_num_mip_levels() - 1);
        float deep_5 = depth_2.read(metal::min(metal::uint2(naga_f2u32(at_15.xy)), metal::uint2(depth_2.get_width(clamped_lod_e525), depth_2.get_height(clamped_lod_e525)) - 1), clamped_lod_e525);
        float _e527 = sunshine(at_15.xy, deep_5, _e497, view, book, sheet, nearest);
        bool _e529 = is_stirred(at_15.xy, deep_5, view, book);
        lit = metal::float2(_e527, _e529 ? 1.0 : 0.0);
    }
    if (show == 4u) {
        metal::float3 _e536 = sky;
        metal::float2 _e542 = lit;
        return Told {metal::float4(_e536 / metal::float3(3.1415927), 1.0), _e272, _e542};
    }
    if (show != 0u) {
        metal::float3 _e554 = chance((show == 1u) ? ((it_15.cluster * 31u) + it_15.thing) : who_1);
        float _e558 = lit.x;
        metal::float3 _e563 = normal_9;
        metal::float3 told_9 = (show == 3u) ? ((_e563 * 0.5) + metal::float3(0.5)) : (_e554 * (0.35 + ((0.65 * _e503) * _e558)));
        metal::float3 _e572 = decoded(told_9);
        metal::float2 _e575 = lit;
        return Told {metal::float4(_e572, 1.0), _e272, _e575};
    }
    metal::float4 _e579 = view.sun;
    metal::float3 _e581 = reflected(_e450, _e579.xyz, _e503);
    metal::float4 _e584 = view.sunlight;
    float _e589 = lit.x;
    metal::float3 _e591 = sky;
    metal::float3 _e594 = mirrored_1;
    float _e602 = worn.hollow;
    sum_2 = ((((_e581 * _e584.xyz) * _e503) * _e589) + (((_e591 * _e450.ambient) + ((_e594 / metal::float3(3.1415927)) * _e450.shine)) * _e602)) + matter_1.emission;
    uint _e610 = lamp_count(lamps, _buffer_sizes);
    if (_e610 > 0u) {
        uint clamped_lod_e617 = metal::min(uint(0), depth_2.get_num_mip_levels() - 1);
        float deep_6 = depth_2.read(metal::min(metal::uint2(naga_f2u32(at_15.xy)), metal::uint2(depth_2.get_width(clamped_lod_e617), depth_2.get_height(clamped_lod_e617)) - 1), clamped_lod_e617);
        if (false) {
            bool _e624 = looks_for_all(view);
            local_25 = !(_e624);
        } else {
            local_25 = true;
        }
        bool by_chance = local_25;
        metal::float2 c_10 = at_15.xy;
        uint _e654 = view.count;
        metal::float3 u_3 = metal::fract((52.982918 * metal::fract(metal::float3(metal::dot(c_10, metal::float2(0.06711056, 0.00583715)), metal::dot(c_10.yx + metal::float2(31.0), metal::float2(0.06711056, 0.00583715)), metal::dot(c_10 + metal::float2(57.0), metal::float2(0.00583715, 0.06711056))))) + (static_cast<float>(naga_mod(_e654, 4096u)) * metal::float3(0.618034, 0.7548777, 0.5698403)));
        uint _e665 = side_of_block(lamps, _buffer_sizes);
        float side_2 = static_cast<float>(_e665);
        metal::uint2 _e679 = view.size;
        uint _e683 = side_of_block(lamps, _buffer_sizes);
        uint _e689 = guesses_at(naga_f2u32(metal::clamp(((at_15.xy / metal::float2(side_2)) + u_3.yz) - metal::float2(0.5), metal::float2(0.0), static_cast<metal::float2>(naga_div(_e679 - metal::uint2(1u), metal::uint2(_e683))))), lamps, _buffer_sizes);
        one = Looked {0.0, 0u, 0.0, 0.0, u_3.x};
        metal::float3 _e701 = spot_at(at_15.xy, deep_6, view);
        uint _e703 = part_of(at_15.xy, deep_6, view);
        uint _e704 = part_at(_e703, lamps, _buffer_sizes);
        uint2 loop_bound_6 = uint2(4294967295u);
        bool loop_init_6 = true;
        while(true) {
            if (metal::all(loop_bound_6 == uint2(0u))) { break; }
            loop_bound_6 -= uint2(loop_bound_6.y == 0u, 1u);
            if (!loop_init_6) {
                uint _e822 = w;
                w = _e822 + 1u;
            }
            loop_init_6 = false;
            uint _e707 = w;
            uint _e710 = lamp_count(lamps, _buffer_sizes);
            if ((_e707 * 32u) < _e710) {
            } else {
                break;
            }
            {
                uint _e712 = w;
                uint _e714 = lamp_word(_e704 + _e712, lamps, _buffer_sizes);
                bits = _e714;
                uint2 loop_bound_7 = uint2(4294967295u);
                while(true) {
                    if (metal::all(loop_bound_7 == uint2(0u))) { break; }
                    loop_bound_7 -= uint2(loop_bound_7.y == 0u, 1u);
                    uint _e716 = bits;
                    if (_e716 != 0u) {
                    } else {
                        break;
                    }
                    {
                        uint _e719 = w;
                        uint _e722 = bits;
                        uint k_20 = (_e719 * 32u) + metal::ctz(_e722);
                        uint _e725 = bits;
                        uint _e726 = bits;
                        bits = _e725 & (_e726 - 1u);
                        metal::uint4 _e734 = lamp_four(16u + (16u * k_20), lamps, _buffer_sizes);
                        metal::float4 there = as_type<metal::float4>(_e734);
                        metal::float3 off_1 = there.xyz - _e701;
                        if (!((metal::dot(off_1, off_1) >= (there.w * there.w)))) {
                            local_26 = true;
                        } else {
                            local_26 = true;
                        }
                        bool _e748 = local_26;
                        if (_e748) {
                            continue;
                        }
                        Lamp _e749 = lamp_of(k_20, lamps, _buffer_sizes);
                        metal::float3 _e750 = normal_9;
                        Brought _e751 = brought(_e749, _e701, _e750, eye_4, agree_6);
                        if (_e751.slant <= 0.0) {
                            continue;
                        }
                        if (!(((_e749.flags & CASTS) == 0u))) {
                            uint _e765 = view.flags;
                            local_27 = (_e765 & BRIGHT) != 0u;
                        } else {
                            local_27 = true;
                        }
                        bool _e771 = local_27;
                        if (_e771) {
                            metal::float3 _e772 = sum_2;
                            metal::float3 _e775 = reflected(_e450, _e751.to, _e751.slant);
                            sum_2 = _e772 + (_e775 * _e751.light);
                            continue;
                        }
                        if (metal::dot(_e497.across, _e751.to) <= 0.0) {
                            continue;
                        }
                        guess_1 = 0.0;
                        if (by_chance) {
                            uint _e789 = lamp_word(_e689 + (k_20 >> 2u), lamps, _buffer_sizes);
                            guess_1 = static_cast<float>((_e789 >> (8u * (k_20 & 3u))) & 255u) / 255.0;
                        } else {
                            if (EACH) {
                                float _e803 = pixel_at(deep_6, view);
                                float _e804 = lamplight(k_20, _e749, _e701 - _e749.at, _e497, _e803, lamps, book, sheet, nearest, _buffer_sizes);
                                guess_1 = _e804;
                            }
                        }
                        float _e805 = guess_1;
                        if (_e805 > 0.0) {
                            metal::float3 _e808 = by_lamps;
                            metal::float3 _e811 = reflected(_e450, _e751.to, _e751.slant);
                            float _e814 = guess_1;
                            by_lamps = _e808 + ((_e811 * _e751.light) * _e814);
                        }
                        Looked _e817 = one;
                        float _e819 = guess_1;
                        Looked _e820 = or_this(_e817, k_20, _e751.light, _e819);
                        one = _e820;
                    }
                }
            }
        }
        float _e825 = one.all;
        if (_e825 > 0.0) {
            float _e829 = one.guess;
            got_1 = _e829;
            if (by_chance) {
                uint _e832 = one.which;
                Lamp _e833 = lamp_of(_e832, lamps, _buffer_sizes);
                uint _e835 = one.which;
                float _e838 = pixel_at(deep_6, view);
                float _e839 = lamplight(_e835, _e833, _e701 - _e833.at, _e497, _e838, lamps, book, sheet, nearest, _buffer_sizes);
                got_1 = _e839;
                float _e840 = got_1;
                float _e842 = one.guess;
                if (_e840 != _e842) {
                    metal::float3 _e844 = normal_9;
                    Brought _e845 = brought(_e833, _e701, _e844, eye_4, agree_6);
                    metal::float3 _e846 = by_lamps;
                    metal::float3 _e849 = reflected(_e450, _e845.to, _e845.slant);
                    float _e852 = got_1;
                    float _e854 = one.guess;
                    float _e857 = one.all;
                    float _e860 = one.own;
                    by_lamps = _e846 + ((_e849 * _e845.light) * (((_e852 - _e854) * _e857) / _e860));
                }
            }
            uint _e865 = one.which;
            float _e866 = got_1;
            float _e867 = told_as(_e865, _e866);
            found = _e867;
        }
        metal::float3 _e868 = sum_2;
        metal::float3 _e869 = by_lamps;
        sum_2 = _e868 + _e869;
    }
    metal::float3 _e871 = sum_2;
    float _e874 = view.near;
    uint clamped_lod_e879 = metal::min(uint(0), depth_2.get_num_mip_levels() - 1);
    float _e879 = depth_2.read(metal::min(metal::uint2(naga_f2u32(at_15.xy)), metal::uint2(depth_2.get_width(clamped_lod_e879), depth_2.get_height(clamped_lod_e879)) - 1), clamped_lod_e879);
    metal::float3 _e881 = past_fog(_e871, _e874 / _e879, view);
    float _e882 = found;
    metal::float2 _e884 = lit;
    return Told {metal::float4(_e881, _e882), _e272, _e884};
}

struct main_Input {
};
[[max_total_threads_per_threadgroup(64)]] kernel void main_(
  metal::uint3 id [[thread_position_in_grid]]
, constant View& view [[user(fake0)]]
, device type_7 const& words [[user(fake0)]]
, device type_8 const& things [[user(fake0)]]
, constant type_13& table [[user(fake0)]]
, device type_18 const& lamps [[user(fake0)]]
, device type_7 const& leaves [[user(fake0)]]
, metal::texture2d_array<float, metal::access::sample> colors [[user(fake0)]]
, metal::texture2d_array<float, metal::access::sample> leans [[user(fake0)]]
, metal::texture2d_array<float, metal::access::sample> grains [[user(fake0)]]
, metal::texture2d_array<float, metal::access::sample> hollows [[user(fake0)]]
, metal::sampler levels [[user(fake0)]]
, device type_18 const& fronts [[user(fake0)]]
, device type_22 const& drawn [[user(fake0)]]
, metal::texture2d<uint, metal::access::sample> seen [[user(fake0)]]
, device type_24 const& matters [[user(fake0)]]
, device Book const& book [[user(fake0)]]
, metal::texture2d<uint, metal::access::sample> sheet [[user(fake0)]]
, metal::sampler nearest [[user(fake0)]]
, metal::depth2d<float, metal::access::sample> depth_2 [[user(fake0)]]
, metal::texture2d<uint, metal::access::sample> known [[user(fake0)]]
, metal::texture2d<float, metal::access::write> out_1 [[user(fake0)]]
, constant _mslBufferSizes& _buffer_sizes [[user(fake0)]]
) {
    Told _e9 = shade_one(metal::float4(static_cast<metal::float2>(id.xy) + metal::float2(0.5), 0.0, 1.0), view, words, things, table, lamps, leaves, colors, leans, grains, hollows, levels, fronts, drawn, seen, matters, book, sheet, nearest, depth_2, known, _buffer_sizes);
    out_1.write(metal::float4(_e9.light.xyz, ((_e9.moved.x + (2.0 * _e9.moved.y)) + (3.0 * _e9.lit.x)) + (4.0 * _e9.lit.y)), metal::uint2(id.xy));
    return;
}
