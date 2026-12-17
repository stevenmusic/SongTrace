// A single native button stays focused when the playback state changes.
export function transportIcon(button,kind){
  const paths={
    play:'M8.25 4.8C7.22 4.18 6 4.9 6 6.1v11.8c0 1.2 1.22 1.92 2.25 1.3l10.1-5.88a1.53 1.53 0 0 0 0-2.64Z',
    pause:'M6 6a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1Zm7.6 0a1 1 0 0 1 1-1H17a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-2.4a1 1 0 0 1-1-1Z',
    back:'M4 5a1 1 0 1 1 2 0v14a1 1 0 1 1-2 0Zm13.5 0a1.4 1.4 0 0 1 2.1 1.2v11.6a1.4 1.4 0 0 1-2.1 1.2L8.6 13.2a1.4 1.4 0 0 1 0-2.4Z'
  };
  if(button.dataset.symbol===kind)return;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',paths[kind]);path.setAttribute('fill','currentColor');
  svg.append(path);button.replaceChildren(svg);button.dataset.symbol=kind;
  const label={play:'播放',pause:'暫停',back:'回到開頭'}[kind];
  button.title=label;button.setAttribute('aria-label',label);
}
