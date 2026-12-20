const localHosts = new Set(['localhost','127.0.0.1']);
const expectedProject = 'https://lykoybacslvmhtzftqsf.supabase.co';
const path = '/functions/v1/rm-employee';
// The same Edge version returns 503 in some automatically selected regions.
const employeeEdgeRegion = 'us-east-1';

export function employeeRequest(location,authorization) {
  const local = localHosts.has(location.hostname);
  const endpoint = local ? location.origin + path : expectedProject + path;
  return async (operation,parameters = {}) => {
    if (!local && (location.protocol !== 'https:' || location.hostname.endsWith('.github.io'))) return {ok:false,code:'denied'};
    try {
      const headers = {'Content-Type':'application/json'};
      if (!local) headers['x-region'] = employeeEdgeRegion;
      if (authorization) {
        const jwt = await authorization();
        if (!jwt) return {ok:false,code:'denied'};
        headers.Authorization = 'Bearer ' + jwt;
      }
      const result = await fetch(endpoint,{
        method:'POST',headers,body:JSON.stringify({operation,...parameters}),credentials:'omit',
        redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6000)
      });
      if (result.status === 404) return {ok:false,code:'disabled'};
      return await result.json();
    } catch { return {ok:false,code:'unavailable'}; }
  };
}
