const SITE = 'https://www.truepeoplesearch.com';
const clean = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');

/** The TruePeopleSearch address for a search; throws with a message to show. */
export function peopleSearchUrl(kind, fields) {
  if (kind === 'name') {
    const name = clean(fields.name);
    if (!name.includes(' ')) throw new Error('Enter a first and last name.');
    const params = new URLSearchParams({ name });
    if (clean(fields.where)) params.set('citystatezip', clean(fields.where));
    return `${SITE}/results?${params}`;
  }
  if (kind === 'phone') {
    const digits = clean(fields.phone).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    if (digits.length !== 10) throw new Error('Enter a 10-digit US phone number.');
    const phoneno = `(${digits.slice(0, 3)})${digits.slice(3, 6)}-${digits.slice(6)}`;
    return `${SITE}/resultphone?${new URLSearchParams({ phoneno })}`;
  }
  const streetaddress = clean(fields.street);
  const citystatezip = clean(fields.where);
  if (!streetaddress || !citystatezip) throw new Error('Enter a street address and a city, state or ZIP.');
  return `${SITE}/resultaddress?${new URLSearchParams({ streetaddress, citystatezip })}`;
}
