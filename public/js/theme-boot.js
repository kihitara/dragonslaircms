// Colour mode before first paint: a stored light/dark choice is applied to
// <html> while the page is still loading. Loaded without defer, in <head>, so it
// runs before anything is drawn. Kept out of the page so the CSP can forbid
// inline script altogether.
try{var t=localStorage.getItem('theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t);}catch(e){}
