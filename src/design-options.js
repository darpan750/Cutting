export const fabrics = ['LYCRA','NON LYCRA','LINEN'];
export const fits = ['STRAIGHT FIT','COMFORT FIT','WIDE LEG','SUPER WIDE LEG','BOOT CUT','BARREL FIT'];
export const belts = ['ROUND ELASTIC','3/4 ELASTIC','FIX BELT'];
export const photoKeys = ['design_photo','design_photo_2'];

// Existing lots can keep their original labels when an unrelated detail changes.
export function choices(labels,placeholder,original) {
  const options = [['',placeholder],...labels.map(label=>[label,label])];
  if (original && !labels.includes(original)) options.push([original,original+' (previous)']);
  return options;
}

export function standardFit(value) {
  const label = value?.trim().toUpperCase();
  return ({STRAIGHT:'STRAIGHT FIT',BOOTCUT:'BOOT CUT'})[label] || label;
}

// Recognise combined labels from the old free-text Fit field without rewriting
// a saved lot. Only an explicit choice in Edit lot saves the suggested split.
export function previousDesign(lot) {
  if (lot.belt_type || !lot.fit) return null;
  const parts = lot.fit.toUpperCase().split(/\s*\/\s*(?=ROUND(?: ELASTIC)?$|3\/4(?: ELASTIC)?$|FIX(?: BELT)?$)/);
  if (parts.length !== 2) return null;
  const fit = standardFit(parts[0]);
  const belt_type = belts.find(b=>b===parts[1] || b.startsWith(parts[1]+' '));
  return fits.includes(fit) && belt_type ? { fit,belt_type } : null;
}
