export function jobQuantities(card, outward){
  const start=Date.parse(card?.issued_on), end=Date.parse(card?.inward_on);
  const days=end>=start ? (end-start)/86400000 : null;
  const count=v=>/^[0-9]{1,9}$/.test(v)?Number(v):null;
  const inward=count(card?.inward_pieces);
  const samples=count(card?.samples)??0;
  return {days,outward,inward,samples,short:inward==null?null:outward-(inward+samples)};
}
