import {costTrade} from './dfm.js?v=unfold-1';
import {$,esc,csv,save} from './order-model.js?v=unfold-1';

const money=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'});
const scenarios=[
  ['High heat excluded','oshReduced','oshLowAll'],
  ['All quoted parts','oshOnly','oshAll'],
  ['Shared parts only',null,'oshShared']
];
const input=(id,label,val)=>'<label>'+label+'<input id="'+id+'" type="number" min="0" step="0.01" value="'+val+'"></label>';
export function pricePanel(quotes){
  const sets=quotes?.sets||{};
  $('costPane').innerHTML='<div class="price-box"><span class="kicker">Standard service / USD</span><h2>Cash due and total cost</h2><p>Compare like quantities. Gift cards reduce cash due and consume credit. The OSH Cut discount is an estimate on the nested parts subtotal. Add any uncovered freight or tax below.</p>'+
  '<div class="price-settings">'+input('qCards','Gift card balance',quotes?.credit??0)+input('qCode','OSH Cut code · %',quotes?.percent??0)+input('qFeesS','Split or SCS fees',0)+input('qFeesO','OSH Cut fees',0)+'</div></div>'+
  '<div class="price-box"><div class="detail-top"><h2>Quote comparison</h2><button class="secondary" id="qCSV">Save CSV</button></div>'+
  (quotes?'<p>Saved '+esc(quotes.asOf)+' · 4130 steel · As cut · Each alternative covers the same set within its row. Supplier prices may change.</p>':'')+
  '<div class="price-settings">'+input('qScs','SendCutSend parts','')+input('qSplit','OSH Cut-only parts',0)+input('qOsh','All OSH Cut parts','')+'</div>'+
  '<p>Use post-nesting totals before your discounts. Set OSH Cut-only parts to zero for a direct vendor comparison.</p><div id="priceAnswer" aria-live="polite"></div></div>'+
  (quotes?'<div class="price-box"><h2>Vendor totals</h2><p>Amounts below exclude the coupon and gift cards. Each link opens a separate alternative with overlapping parts.</p><p class="cart-note">'+esc(quotes.cartNote||'The SendCutSend amount excludes other cart items.')+'</p><div class="price-grid" id="liveTotals"></div></div>':'');
  let report=[];
  function calculate(){
    try{
      const val=id=>$(id).value.trim()===''?null:Number($(id).value);
      const credit=val('qCards'),percent=val('qCode'),scsFees=val('qFeesS'),oshFees=val('qFeesO');
      const trade=(scs,osh,feesS=0,feesO=0)=>costTrade({scs,osh,credit,percent,scsFees:feesS,oshFees:feesO});
      const cases=[];
      if(['qScs','qSplit','qOsh'].every(id=>val(id)!==null))cases.push(['Custom amounts',val('qScs'),val('qSplit'),val('qOsh')]);
      if(quotes)for(const [name,both,all] of scenarios){
        const scs=name==='High heat excluded'?(sets.scsReduced||sets.scsShared):sets.scsShared;
        if(scs&&sets[all]&&(!both||sets[both]))cases.push([name+' · '+sets[all].pieces+' pcs',scs.net,both?sets[both].net:0,sets[all].net]);
      }
      const table=cases.map(([name,scs,extra,all])=>{
        const base=trade(scs,extra,scsFees),combined=trade(0,all,0,oshFees);
        const cash=Math.round((base.scsCash+base.oshValue)*100)/100;
        const cost=Math.round((base.scsValue+base.oshValue)*100)/100;
        const first=extra?'Split':'SendCutSend';
        const second='OSH Cut';
        return {name,scs,extra,all,first,cash,total:cost,other:combined.oshValue,used:base.creditUsed,remaining:base.remaining,
          lowest:cash===combined.oshValue?'Tie':cash<combined.oshValue?first:second,
          economic:cost===combined.oshValue?'Tie':cost<combined.oshValue?first:second};
      });
      report=[['Case','SendCutSend','OSH Cut portion','All OSH Cut','SCS credit used','Split cash','Split cost','All OSH Cut after code','Lowest cash','Lowest cost','Gift balance','Discount %','Split fees','OSH-only fees'],...table.map(t=>[t.name,t.scs,t.extra,t.all,t.used,t.cash,t.total,t.other,t.lowest,t.economic,t.remaining,percent,scsFees,oshFees])];
      $('qCSV').disabled=!table.length;
      $('priceAnswer').innerHTML=table.length?table.map(t=>'<article class="price-row"><div><strong>'+t.name+'</strong><p>'+t.first+' uses '+money(t.used)+' of credit and leaves '+money(t.remaining)+'.</p></div><div><small>'+t.first+' cash</small><strong>'+money(t.cash)+'</strong><small>'+money(t.total)+' total value</small></div><div><small>All OSH Cut</small><strong>'+money(t.other)+'</strong><small>Credit retained</small></div><div><small>Least cash · '+t.lowest+'</small><strong>'+money(Math.abs(t.other-t.cash))+' difference</strong><small>Least total cost · '+t.economic+'</small></div></article>').join(''):'<p>Enter both supplier amounts to compare.</p>';
    }catch(err){$('priceAnswer').textContent=err.message;$('qCSV').disabled=true;}
  }
  if(quotes){
    $('liveTotals').innerHTML=Object.values(sets).map(s=>{
      const url=new URL(s.url);
      const link=['https://app.oshcut.com','https://app.sendcutsend.com'].includes(url.origin)?'<a target="_blank" rel="noopener noreferrer" href="'+esc(url.href)+'">Open quote ↗</a>':'';
      return '<article><b>'+esc(s.vendor)+' · '+Number(s.pieces)+' pcs</b><strong>'+money(s.net)+'</strong><p>'+money(s.standard)+' less '+money(s.saving)+' nesting</p>'+link+'</article>';
    }).join('');
  }
  $('costPane').oninput=calculate;$('qCSV').onclick=()=>save('tab-cost-comparison.csv',csv(report));calculate();
}
