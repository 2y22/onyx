// Small build experiment limited to one class with parameter properties.
import ts from 'typescript'
import { mappings } from './model'
const [map] = mappings
const file = ts.createSourceFile('model.ts',await Bun.file('model.ts').text(),ts.ScriptTarget.Latest,true)
const entity = file.statements.filter(ts.isClassDeclaration).find(c=>c.name?.text===map.entity.name)!
const args = entity.members.find(ts.isConstructorDeclaration)!.parameters
const fields = args.map(p=>p.name.getText())
const types = args.map(p=>p.type!.getText())
function validate(columns:Record<string,string>){
  for (const [i,key] of fields.entries()){
    if(columns[key]!==types[i]){
      const pos=file.getLineAndCharacterOfPosition(args[i].name.getStart())
      throw Error(`model.ts:${pos.line+1}:${pos.character+1} User.${key} expects ${types[i]}, projection supplies ${columns[key]??'no column'}`)
    }
  }
}
for(const broken of [{id:'number',email:'string'}, {id:'string',email:'string',nickname:'string|null'}]){
  try {validate({...broken} as Record<string,string>)} catch(e){console.log(String(e))}
}
validate({id:'number',email:'string',nickname:'string|null'})
const select = `select ${fields.join(', ')} from ${map.table}`
await Bun.write('generated.ts',`// Prototype output of generate.ts
import {User} from './model'
export const mapping = { fields: ${JSON.stringify(fields)} as const }
export const select = '${select}'
export const point = '${select} where ${map.key} = $1'
export function hydrate(row: ${'{'+fields.map((k,i)=>k+':'+types[i]).join(', ')+'}'}) {
  return new User(${fields.map(f=>'row.'+f).join(', ')})
}
`)
