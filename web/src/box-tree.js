// Boxes by place: which of them meet a box, or a box on its way. A binary tree
// cut at the median, so a question looks at a few of them instead of all. The
// boxes may move: `refit` follows them, and the tree is cut again once they
// have moved so much that it no longer sorts them.
const LEAF=4;

/** `boxes` is a list of `[low, high]`, each `[x, y, z]`; an index names one of them. */
export function createBoxTree(boxes){
  const count=boxes.length, order=Uint32Array.from({length:count},(_,i)=>i), at=[];
  const low=[], high=[], left=[], right=[], from=[], to=[];
  let surface=0, visits=0;
  const enclose=node=>{
    const l=[Infinity,Infinity,Infinity], h=[-Infinity,-Infinity,-Infinity], join=(a,b)=>{for(let k=0;k<3;k++){if(a[k]<l[k])l[k]=a[k];if(b[k]>h[k])h[k]=b[k];}};
    if(left[node]<0)for(let i=from[node];i<to[node];i++)join(boxes[order[i]][0],boxes[order[i]][1]);
    else{join(low[left[node]],high[left[node]]);join(low[right[node]],high[right[node]]);}
    low[node]=l;high[node]=h;
    const [x,y,z]=h.map((v,k)=>v-l[k]);
    return x*y+y*z+z*x;
  };
  const cut=(a,b)=>{
    const node=low.push(null)-1;
    high.push(null);left.push(-1);right.push(-1);from.push(a);to.push(b);
    if(b-a>LEAF){
      const middle=k=>i=>boxes[i][0][k]+boxes[i][1][k], span=[0,1,2].map(k=>{
        let l=Infinity, h=-Infinity;
        for(let i=a;i<b;i++){const v=middle(k)(order[i]);if(v<l)l=v;if(v>h)h=v;}
        return h-l;
      });
      const key=middle(span.indexOf(Math.max(...span)));
      order.subarray(a,b).sort((i,j)=>key(i)-key(j)||i-j);
      const half=(a+b)>>1;
      left[node]=cut(a,half);right[node]=cut(half,b);
    }
    return node;
  };
  const total=()=>{let sum=0;for(let node=low.length-1;node>=0;node--)sum+=enclose(node);return sum;};
  const build=()=>{for(const list of [low,high,left,right,from,to])list.length=0;if(count){cut(0,count);surface=total();}};
  build();
  // A node is told after its parent: going backwards meets the parts before the whole.
  return {
    get size(){return count;},
    /** Boxes and nodes looked at since the tree was made. */
    get visits(){return visits;},
    /** The boxes were written anew, in place. */
    refit(){if(count&&total()>2*surface)build();},
    /** Calls `visit(index)` for every box that meets this one. */
    near(l,h,visit){
      if(!count)return;
      at.length=0;at.push(0);
      while(at.length){
        const node=at.pop(), a=low[node], b=high[node];
        visits++;
        if(a[0]>h[0]||b[0]<l[0]||a[1]>h[1]||b[1]<l[1]||a[2]>h[2]||b[2]<l[2])continue;
        if(left[node]>=0){at.push(right[node],left[node]);continue;}
        for(let i=from[node];i<to[node];i++){
          const [c,d]=boxes[order[i]];
          visits++;
          if(!(c[0]>h[0]||d[0]<l[0]||c[1]>h[1]||d[1]<l[1]||c[2]>h[2]||d[2]<l[2]))visit(order[i]);
        }
      }
    },
    /** The same for a box carried by `motion`: `visit(index, share)`, the share of the motion at which the two boxes meet. */
    along(l,h,motion,visit){
      if(!count)return;
      at.length=0;at.push(0);
      while(at.length){
        const node=at.pop();
        visits++;
        if(entry(l,h,motion,low[node],high[node])<0)continue;
        if(left[node]>=0){at.push(right[node],left[node]);continue;}
        for(let i=from[node];i<to[node];i++){
          const [c,d]=boxes[order[i]], share=entry(l,h,motion,c,d);
          visits++;
          if(share>=0)visit(order[i],share);
        }
      }
    },
  };
}

/** When a box `[l, h]` carried by `motion` first meets the box `[a, b]`: a share of the motion, or -1. */
export function entry(l,h,motion,a,b){
  let enter=0, leave=1;
  for(let k=0;k<3;k++){
    const m=motion[k];
    if(m===0){if(l[k]>b[k]||h[k]<a[k])return -1;continue;}
    const first=((m>0?a[k]-h[k]:b[k]-l[k]))/m, last=((m>0?b[k]-l[k]:a[k]-h[k]))/m;
    if(first>enter)enter=first;
    if(last<leave)leave=last;
    if(enter>leave)return -1;
  }
  return enter;
}
