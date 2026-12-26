// Close to what markets accepts, to catch typing mistakes; markets checks the addresses again.
const ADDRESS = /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[a-z0-9-]+\.)+[a-z0-9-]+$/;
const LONGEST = 254;

export interface AddressList {
  /** In lower case, each once, in the order they were typed. */
  addresses: string[];
  /** What is no e-mail address, as it was typed. */
  wrong: string[];
}

/** "Ana Novak <ana@example.org>", as mail programs copy it, gives the address alone. */
const withoutName = (entry: string): string => {
  const start = entry.lastIndexOf("<");
  return start >= 0 && entry.endsWith(">") ? entry.slice(start + 1, -1) : entry;
};

/** The addresses of a typed or pasted list, separated by commas, semicolons, spaces or lines. */
export function readAddresses(text: string): AddressList {
  const addresses = new Set<string>();
  const wrong: string[] = [];
  for (const entry of text.split(/[,;\n]/)) {
    for (const word of withoutName(entry.trim()).split(/\s+/)) {
      if (word === "") continue;
      const address = word.toLowerCase();
      if (address.length <= LONGEST && ADDRESS.test(address)) addresses.add(address);
      else wrong.push(word);
    }
  }
  return { addresses: [...addresses], wrong };
}
