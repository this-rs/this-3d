/**
 * Runs `work`. An error it throws says where in the document it came from, as
 * `error.place = {path, id}`, unless something further in has already said.
 */
export function placed(path,id,work){
  try{return work();}
  catch(error){
    if(error!==null&&typeof error==='object'&&error.place===undefined)error.place={path,...(typeof id==='string'?{id}:{})};
    throw error;
  }
}
