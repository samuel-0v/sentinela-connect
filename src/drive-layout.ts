import {localDay,localParts,timezone,cameraKey} from './config.js';

const clock = new Intl.DateTimeFormat('pt-BR', {
  timeZone: timezone, hourCycle:'h23', hour:'2-digit', minute:'2-digit'
});

export function cameraLabel(id:string, value?:string) {
  const name = value?.trim().replace(/[\\/]/g, '-') || (id==='sala'?'Sala':id);
  return name.charAt(0).toLocaleUpperCase('pt-BR') + name.slice(1);
}

export function driveLayout(start:Date,end:Date) {
  const p = localParts(start);
  const time = (date:Date) => clock.format(date).replace(':','h');
  return {
    folders:[p.year,p.month,localDay(start),p.hour+'h'],
    filename:time(start)+'-'+time(end)+'.mkv'
  };
}

export function recordingProperties(id:string,start:string,end:string) {
  const key = id==='sala' ? 'camera_bundle_start' : 'bundle_'+cameraKey(id);
  return {[key]:start,camera_bundle_end:end,source_camera:id,camera_day:localDay(new Date(start)),camera_version:'2'};
}
