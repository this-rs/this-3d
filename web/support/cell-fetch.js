// A tile's file over the network: what a page has, and what Node has for http.
export async function fetchTile(url,{signal,priority,reload}){
  let response;
  try{
    response=await fetch(url,{signal,...(priority?{priority}:{}),...(reload?{cache:'reload'}:{})});
    if(response.ok)return new Uint8Array(await response.arrayBuffer());
  }catch(error){throw Object.assign(new Error('no answer for '+url+': '+error?.message),{again:true});}
  // Nobody will find a file that is not there by asking again; a server that is busy or down may answer later.
  throw Object.assign(new Error(url+' answers '+response.status),{again:response.status>=500||response.status===429||response.status===408});
}
