// Cenovnik koji koristi SERVER. Cene u porudžbini uvek računa Worker iz ovog fajla,
// pa kupac ne može da ih promeni u svom pregledaču.
// VAŽNO: kad menjate cene ili proizvode u public/app.js, promenite ih i ovde.
// maxPhotos / maxCopies: kalendar prima tačno jednu fotografiju (u jednoj kopiji).
// perPhoto: količina = ukupan broj kopija fotografija (3 slike, jedna 3 puta = 5 komada).

export const PRODUCTS = {
  foto: { name: 'Fotografije', o1Label: 'Format', o1: ['13×18', '20×30', '30×40'], prices: [220, 320, 480], o2Label: '', o2: [] },
  kal: { name: 'Kalendari', o1Label: 'Dimenzije', o1: ['30×40 cm'], prices: [600], o2Label: 'Kalendar', o2: ['Katolički', 'Pravoslavni'], maxPhotos: 1, maxCopies: 1 },
  mag: { name: 'Magneti', o1Label: 'Dimenzije', o1: ['7×5 cm'], prices: [250], o2Label: '', o2: [], perPhoto: true },
  priv: { name: 'Privesci', o1Label: 'Dimenzije', o1: ['3,5×4,5 cm'], prices: [250], o2Label: '', o2: [], perPhoto: true },
  knj: { name: 'Foto knjige', o1Label: '', o1: [], prices: [2000], o2Label: '', o2: [] },
  plat: { name: 'Foto na platnu', o1Label: 'Dimenzije', o1: ['30×40 cm'], prices: [2000], o2Label: '', o2: [], perPhoto: true }
};

export const PACKAGES = [
  { name: 'Mala čarolija', price: 2400, slots: [
    { label: 'Fotografije 13×18' },
    { label: 'Privesci' }
  ] },
  { name: 'Praznična radost', price: 2600, slots: [
    { label: 'Fotografije 13×18' },
    { label: 'Kalendar', choiceLabel: 'Kalendar', choices: ['Katolički', 'Pravoslavni'], maxPhotos: 1, maxCopies: 1 }
  ] },
  { name: 'Kutija uspomena', price: 2800, slots: [
    { label: 'Foto buk' },
    { label: 'Kalendar', choiceLabel: 'Kalendar', choices: ['Katolički', 'Pravoslavni'], maxPhotos: 1, maxCopies: 1 },
    { label: 'Privesci ili magneti', choiceLabel: 'Izbor', choices: ['Privesci', 'Magneti'] }
  ] },
  { name: 'Uspomene na platnu', price: 3100, slots: [
    { label: 'Fotografija na platnu' },
    { label: 'Kalendar', choiceLabel: 'Kalendar', choices: ['Katolički', 'Pravoslavni'], maxPhotos: 1, maxCopies: 1 },
    { label: 'Fotografije 13×18' }
  ] }
];
