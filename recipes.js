const recipes=[
 {name:'Greek Lemon Chicken',photo:'chicken',tag:'Beginner favorite',time:30,category:['Quick & Easy','Healthy'],desc:'A bright, beginner-friendly dinner.',ingredients:[['Chicken breast',400,'g'],['Lemon',1,'whole'],['Garlic',3,'cloves'],['Olive oil',2,'tbsp']],steps:[
 ['Prepare the ingredients','Slice the lemon, mince the garlic and pat the chicken dry.',120,'prep'],
 ['Warm the olive oil','Heat the olive oil in a large skillet over medium heat.',60,'heat'],
 ['Sauté the garlic','Stir continuously for 2 minutes.',120,'garlic'],
 ['Sear the chicken','Add the chicken and turn once both sides are golden.',360,'sear'],
 ['Finish with lemon','Add lemon juice and a splash of water. Cover and simmer until the chicken reaches 74°C inside.',480,'lemon'],
 ['Rest and serve','Rest the chicken for 3 minutes. Spoon the lemon sauce over each serving.',180,'chicken']]},
 {name:'Creamy Pesto Pasta',photo:'pasta',tag:'Weeknight win',time:20,category:['Quick & Easy','Comfort'],desc:'Fresh basil pesto and a silky cream sauce.',ingredients:[['Pasta',180,'g'],['Basil pesto',3,'tbsp'],['Cream',60,'ml'],['Parmesan',20,'g']],steps:[
 ['Boil the water','Fill a pot with salted water and bring it to a boil.',300,'heat'],
 ['Cook the pasta','Stir in the pasta and cook according to the package instructions.',480,'boil'],
 ['Warm the cream','Warm the cream in a skillet over low heat.',60,'heat'],
 ['Stir in the pesto','Remove the skillet from the heat and stir in the basil pesto.',60,'stir'],
 ['Toss the pasta','Reserve a little pasta water, then drain and toss with the sauce.',60,'stir'],
 ['Plate and serve','Divide the pasta between bowls and finish with Parmesan.',60,'pasta']]}
];
function stepArt(k){
 if(['chicken','pasta','garlic'].includes(k))return '<img class="stepPhoto" src="assets/'+k+'.webp" alt="">';
 const art={
 prep:'<rect x="71" y="32" width="186" height="112" rx="18" fill="#bb8757"/><ellipse cx="122" cy="86" rx="29" ry="27" fill="#f4ce56"/><circle cx="122" cy="86" r="20" fill="#fff1b2"/><path d="m165 107 48-54 12 9-46 54z" fill="#d9dfda"/><path d="m163 109-14 18" stroke="#604a3c" stroke-width="12"/>',
 heat:'<path d="M105 91c0 49 91 49 96 0z" fill="#41534c"/><path d="m199 94 52-14" stroke="#7c5a40" stroke-width="10"/><ellipse cx="153" cy="91" rx="48" ry="10" fill="#7b8880"/><ellipse cx="153" cy="90" rx="24" ry="4" fill="#e4c166"/><path d="M130 69q-10-9 0-20m20 18q-10-12 0-23m20 26q-10-9 0-20" fill="none" stroke="#a69a88" stroke-width="3"/>',
 lemon:'<ellipse cx="158" cy="102" rx="68" ry="28" fill="#eee4cb"/><ellipse cx="158" cy="98" rx="52" ry="19" fill="#be8754"/><path d="M148 47l57 21a30 30 0 0 1-57-21" fill="#e5bd43"/><path d="m154 51 45 16a24 24 0 0 1-45-16" fill="#fff2b4"/><path d="m163 78-3 8m13-4-3 8" stroke="#cda73b" stroke-width="3"/>',
 sear:'<ellipse cx="153" cy="95" rx="72" ry="33" fill="#47564e"/><path d="m214 87 39-16" stroke="#65503d" stroke-width="12"/><path d="M109 94q10-29 43-10t-10 26q-31 7-33-16m58-14q25-10 32 8t-24 14q-22-4-8-22" fill="#cf965f"/>',
 boil:'<path d="M104 72h104v45q0 12-12 12h-80q-12 0-12-12z" fill="#768779"/><path d="M118 60q-8-12 0-24m22 24q-8-12 0-24" fill="none" stroke="#a69a88" stroke-width="4"/><path d="m160 85 33-48m-24 45 30-47m-21 45 29-41" stroke="#deb34d" stroke-width="5"/>',
 stir:'<ellipse cx="154" cy="102" rx="70" ry="27" fill="#e7debf"/><ellipse cx="154" cy="99" rx="54" ry="17" fill="#8e9c65"/><path d="m161 93 56-47" stroke="#966c45" stroke-width="10"/><ellipse cx="157" cy="96" rx="14" ry="7" fill="#ac845d"/>'};
 return '<svg class="art" viewBox="0 0 320 165" aria-hidden="true"><ellipse cx="158" cy="134" rx="92" ry="7" fill="#e1d7c8"/>'+art[k]+'</svg>';
}