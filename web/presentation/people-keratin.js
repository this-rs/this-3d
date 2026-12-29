// The bed is vascular, the free end is keratin over air. The two share a
// continuous surface. Coordinates in mm are attached to the rest plate,
// including around the fold, so detail moves with the digit.
import {DoubleSide,MeshPhysicalMaterial} from 'three';

const channels=`
  varying vec2 donor;
  varying vec2 plate;
  varying vec4 bed;
  varying vec3 response;
  varying vec3 plateMm;
`;

const relief=`
  float cellNail(vec2 i){
    vec3 a=fract(i.xyx*vec3(.1031,.11369,.13787));
    a+=dot(a,a.yzx+19.19);
    return fract((a.x+a.y)*a.z);
  }
  float grainNail(vec2 p){
    vec2 i=floor(p),u=fract(p);
    u=u*u*(3.-2.*u);
    return mix(mix(cellNail(i),cellNail(i+vec2(1,0)),u.x),
               mix(cellNail(i+vec2(0,1)),cellNail(i+1.),u.x),u.y)-.5;
  }
  // Recover a surface gradient in view space without relying on UV
  // tangents. Use the same relief on both specular lobes.
  vec3 nailNormal(vec3 n,vec3 p,float height){
    vec3 u=dFdx(p),v=dFdy(p),a=cross(v,n),b=cross(n,u);
    float det=dot(a,u);
    vec3 grad=a*dFdx(height)+b*dFdy(height);
    return normalize(n-grad*sign(det)/max(1.e-15,abs(det)));
  }
`;

export function plateMaterial(skin){
  const m=new MeshPhysicalMaterial({name:'Keratin',color:0xffffff,roughness:.36,ior:1.51,
    clearcoat:.19,clearcoatRoughness:.29,transparent:true,forceSinglePass:true,
    vertexColors:true,side:DoubleSide});
  m.onBeforeCompile=shader=>{
    shader.uniforms.pigment={value:skin};
    shader.vertexShader=`attribute vec2 bedUv; attribute vec4 bedShape;
      attribute vec3 bedResponse; attribute vec3 bedMetric;
      ${channels}${shader.vertexShader}`.replace('#include <begin_vertex>',`$&
      plate=uv; donor=bedUv; bed=bedShape; response=bedResponse; plateMm=bedMetric;`);
    shader.fragmentShader=`uniform sampler2D pigment;
      ${channels}${relief}${shader.fragmentShader}`
      .replace('#include <color_fragment>',`$&
        float x=plate.x,y=plate.y,phase=bed.x;
        vec3 skinTint=texture2D(pigment,donor).rgb;
        float fold=step(1.5,y),f=clamp(y-2.,0.,1.);
        vec2 mm=plateMm.xy+vec2(17.,31.)*phase;
        float footprint=max(length(dFdx(mm)),length(dFdy(mm)));
        float fine=1.-smoothstep(.024,.088,footprint);
        float coarse=1.-smoothstep(.08,.33,footprint);
        float depthFactor=smoothstep(.25,.62,plateMm.z);
        float mottling=grainNail(mm*.48)+.48*grainNail(mm*1.6);
        float dry=grainNail(mm*5.2)*coarse+.51*grainNail(mm*19.)*fine;
        // Irregular longitudinal growth, with finer ridges superimposed.
        float line=mm.x+.054*mottling+.09*sin(mm.x*.83+mm.y*.51);
        float flute=grainNail(vec2(3.84*line,.33*mm.y))*coarse;
        float hairline=grainNail(vec2(12.4*line,.78*mm.y))*fine;
        float growth=grainNail(vec2(line*1.47,mm.y*.117));
        float ridges=flute+.68*hairline+.55*growth;
        float irregular=grainNail(vec2(mm.x*.56,phase))+.48*grainNail(vec2(mm.x*2.9,phase));
        float moon=bed.y*sqrt(max(0.,1.-1.55*x*x));
        float luna=(1.-smoothstep(moon-.035,moon+.054,y+.016*irregular))
          *smoothstep(.018,.11,bed.y)*(1.-smoothstep(.56,.91,abs(x)));
        // Junction of the living bed and the underside of the free edge.
        // Leave the short translucent onychodermal band ahead of it.
        float edge=y+(.045+.011*sin(phase))*x*x+bed.z-1.+.024*irregular+.006*flute+.009*x*sin(phase);
        float blur=.018+.45*fwidth(y);
        float freeEdge=smoothstep(-blur,blur,edge);
        float band=1.-smoothstep(.002,.047+blur,abs(edge+.035));
        float lateral=smoothstep(.64,1.,abs(x));
        float root=1.-smoothstep(.01,.19,y);
        float border=max(lateral*(1.-smoothstep(.72,.97,y)),root);
        float flank=max(1.-smoothstep(.0,.06,y),smoothstep(.89,1.,abs(x))*(1.-freeEdge));
        float blush=(1.-smoothstep(.48,.97,abs(x)))*smoothstep(.05,.4,y);
        float blood=blush*(1.-luna)*(1.-freeEdge)*(1.-response.x);
        vec3 living=mix(diffuseColor.rgb,skinTint,.06+.31*bed.w+.16*border);
        living*=vec3(1.,.959,.975)+blood*vec3(.047,-.14,-.066);
        // Color underneath does not follow the entire surface relief.
        // Fine variations are elongated along the capillary bed.
        float capillary=grainNail(vec2(mm.x*5.12,mm.y*1.13))*coarse;
        living*=1.+vec3(.052,.15,.13)*(mottling+blood*capillary);
        living*=1.-border*vec3(.24,.35,.34)-.24*flank;
        living*=1.-band*vec3(.061,.238,.21);
        living=mix(living,vec3(.708,.626,.586),luna*(.19+.13*bed.y/.2));
        float white=smoothstep(.09,.75,y+.072*mottling)*response.x*(1.-.75*lateral);
        living=mix(living,vec3(.784,.656,.573),.62*white);
        vec3 margin=mix(skinTint,vec3(.74,.665,.549),.57+.17*depthFactor);
        margin*=.91+.14*mottling+.109*dry+.097*ridges;
        living=mix(living,margin,(.48+.25*depthFactor)*freeEdge);
        living*=1.+ridges*(.044+.045*response.y)+.034*dry;
        float film=1.-smoothstep(.004,.036,y-.019*irregular-.005*dry);
        living=mix(living,mix(skinTint,vec3(.702,.494,.383),.59),film*(.52+.16*dry));
        // Fold coordinates run across the lip. The recess occludes the
        // bed, the proximal crest is dry and lightly scattering.
        float seam=f+.044*dry+.033*mottling;
        float groove=.935-.51*exp(-62.*(seam-.31)*(seam-.31))+.078*exp(-72.*(seam-.66)*(seam-.66));
        vec3 cuticle=mix(skinTint,vec3(.68,.415,.315),.13*(1.-f)+.082*dry);
        diffuseColor.rgb=mix(living,cuticle*groove*(1.+.15*dry+.086*mottling),fold);
        diffuseColor.a*=mix(1.,x*(1.-smoothstep(.54,.98,f+.043*dry)),fold);
        float crest=(1.-fold)*(.86+.53*response.y);
        float microns=(6.3*flute+2.1*hairline+8.8*growth*coarse)*crest
          +dry*(1.4+1.6*freeEdge+8.*fold)+5.5*mottling*coarse;
      `).replace('#include <roughnessmap_fragment>',`$&
        roughnessFactor=clamp(mix(response.z+.041+.028*(1.-coarse)+.106*flute+.076*mottling+
          .14*freeEdge+.096*flank+.027*band,.59+.105*dry,fold),.21,.78);
      `).replace('#include <normal_fragment_maps>',`$&
        normal=nailNormal(normal,-vViewPosition,microns*1.e-6);
      `).replace('#include <clearcoat_normal_fragment_begin>',`$&
        #ifdef USE_CLEARCOAT
          clearcoatNormal=normal;
        #endif
      `).replace('#include <lights_physical_fragment>',`$&
        #ifdef USE_CLEARCOAT
          material.clearcoat*=(1.-fold)*(1.-.72*freeEdge)*(1.-.51*response.y);
          material.clearcoatRoughness=clamp(material.roughness*.79,.165,.58);
        #endif
      `);
  };
  return m;
}
