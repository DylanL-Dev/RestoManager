// RM-SEC-04: externalised verbatim from login.html so the page can use script-src 'self'.
import {supabaseEnvironment} from './restomanager-env.js?v=20261109-twins1';
const label=document.getElementById('environmentLabel');label.dataset.env=supabaseEnvironment.name;
label.textContent=supabaseEnvironment.name==='DEV'?'DEV · Environnement de test':'PRODUCTION · Espace professionnel';label.hidden=false;

// The separate employee station is only available from the two verified DEV manager origins.
// Never carry credentials, session tokens or association data across the origin boundary.
const employeeAccess=document.getElementById('employeeAccess');
if(employeeAccess&&supabaseEnvironment.name==='DEV'&&['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com'].includes(location.origin)){
  employeeAccess.href='https://livefloor-employee-dev.onrender.com/employee-station.html';
  employeeAccess.hidden=false;
}
