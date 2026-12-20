'use strict';
// RM-015 — thème clair/sombre du portail public. Suit le système par défaut ; un choix explicite
// est mémorisé sur cet appareil seulement (préférence d'affichage, aucune donnée personnelle).
(function(){
 var KEY='rm-portal-theme',root=document.documentElement;
 function stored(){try{var v=localStorage.getItem(KEY);return v==='dark'||v==='light'?v:'';}catch(e){return '';}}
 function system(){return window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}
 function current(){return root.dataset.theme||system();}
 var initial=stored();if(initial)root.dataset.theme=initial;
 function sync(button){
  var dark=current()==='dark';button.setAttribute('aria-pressed',String(dark));
  var meta=document.querySelector('meta[name=theme-color]');if(meta)meta.content=dark?'#0f1f1a':'#146c55';
 }
 document.addEventListener('DOMContentLoaded',function(){
  var button=document.getElementById('themeToggle');if(!button)return;button.hidden=false;sync(button);
  button.addEventListener('click',function(){
   var next=current()==='dark'?'light':'dark',box=button.getBoundingClientRect();
   function apply(){root.dataset.theme=next;try{localStorage.setItem(KEY,next);}catch(e){}sync(button);}
   var calm=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
   if(!calm&&document.startViewTransition){
    root.style.setProperty('--rm-theme-x',Math.round(box.left+box.width/2)+'px');root.style.setProperty('--rm-theme-y',Math.round(box.top+box.height/2)+'px');
    document.startViewTransition(apply);
   }else apply();
  });
  if(window.matchMedia)matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(){if(!stored())sync(button);});
 });
})();
