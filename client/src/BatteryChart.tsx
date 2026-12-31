import {useState} from 'react';

export type Sample={at:number;percent:number;plugged:boolean;temperature:number|null};
const hour=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'});
const day=86400000;
const temp=(value:number)=>value.toLocaleString('pt-BR',{maximumFractionDigits:1})+' °C';

export function BatteryChart({samples}:{samples:Sample[]}){
  const [thermal,setThermal]=useState(false);
  const [selected,select]=useState<number>();
  let discharge=0,unpluggedMs=0;
  for(let i=1;i<samples.length;i++){
    const before=samples[i-1],after=samples[i];
    const elapsed=after.at-before.at;
    if(!before.plugged&&!after.plugged&&elapsed>0&&elapsed<=360000){
      discharge+=before.percent-after.percent;
      unpluggedMs+=elapsed;
    }
  }
  const minutes=Math.floor(unpluggedMs/60000);
  const values=thermal?samples.filter(p=>p.temperature!==null):samples;
  const last=values.at(-1);
  const end=Math.max(Date.now(),samples.at(-1)?.at??0);
  const start=end-day;
  const value=(p:Sample)=>thermal?p.temperature!:p.percent;
  const format=(n:number)=>thermal?temp(n):n+'%';
  const high=thermal?Math.max(50,Math.ceil(Math.max(...values.map(value))/10)*10):100;
  const low=thermal?Math.min(20,Math.floor(Math.min(...values.map(value))/10)*10):0;
  const x=(p:Sample)=>Math.max(0,(p.at-start)/day*1000);
  const y=(n:number)=>(high-n)/(high-low)*140+4;
  const path=values.map((p,i)=>(!i||p.at-values[i-1].at>360000?'M':'L')+x(p).toFixed(2)+','+y(value(p)).toFixed(2)).join(' ');
  function nearest(at:number){
    return values.reduce((best,p,i)=>Math.abs(p.at-at)<Math.abs(values[best].at-at)?i:best,0);
  }
  function inspect(e:React.PointerEvent<HTMLInputElement>){
    const box=e.currentTarget.getBoundingClientRect();
    const at=start+day*(e.clientX-box.left)/box.width;
    select(values[nearest(at)].at);
  }
  const index=selected===undefined?values.length-1:nearest(selected);
  const current=values[index];
  const description=current?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit'}).format(current.at)+' '+hour.format(current.at)+' · '+format(value(current))+' · '+(current.plugged?'Na tomada':'Fora da tomada'):'';
  return <section className="battery-chart" aria-label="Histórico de bateria">
    <header><h3>Últimas 24 horas</h3>
      <div role="group" aria-label="Métrica">
        <button aria-pressed={!thermal} onClick={()=>{setThermal(false);select(undefined)}}>Carga</button>
        <button aria-pressed={thermal} onClick={()=>{setThermal(true);select(undefined)}}>Temperatura</button>
      </div>
    </header>
    {!last?<p>Sem leituras de {thermal?'temperatura':'carga'} nas últimas 24 horas.</p>:<>
      {!thermal&&minutes>0&&<p className="usage">Consumo fora da tomada · {Math.max(0,discharge)}% em {Math.floor(minutes/60)} h {minutes%60} min</p>}
      <div className="reading"><output>{description}</output>
        {selected!==undefined&&<button onClick={()=>select(undefined)}>Última leitura</button>}</div>
      <div className="chart-grid">
        <div className="chart-labels">{[high,(high+low)/2,low].map(v=><span key={v}>{format(v)}</span>)}</div>
        <div>
          <div className="chart-plot">
            <svg viewBox="0 0 1000 148" preserveAspectRatio="none" aria-hidden="true">
              {[4,74,144].map(h=><path key={h} d={'M0 '+h+'H1000'} stroke="var(--line)"/>)}
              <path d={'M0 '+y(thermal?45:20)+'H1000'} stroke="var(--warn)" strokeDasharray="5 7" opacity=".65"/>
              <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
              <path d={'M'+x(current)+' 0V148'} stroke="var(--accent)" vectorEffect="non-scaling-stroke" opacity=".5"/>
            </svg>
            <i style={{left:x(current)/10+'%',top:y(value(current))/148*100+'%'}}/>
            <input type="range" aria-label="Consultar leitura" min={0} max={Math.max(0,values.length-1)} value={index}
              aria-valuetext={description} onChange={e=>select(values[e.currentTarget.valueAsNumber].at)}
              onPointerDown={e=>{e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);inspect(e)}}
              onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))inspect(e)}}
              onPointerUp={inspect}/>
          </div>
          <div className="chart-times">{[0,6,12,18,24].map(h=><span key={h}>{hour.format(start+h*3600000)}</span>)}</div>
        </div>
      </div>
      <small>Linha tracejada · {thermal?'45 °C':'20%'} · Horário de Brasília</small>
    </>}
  </section>;
}
