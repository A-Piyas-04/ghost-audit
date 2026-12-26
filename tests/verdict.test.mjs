import test from 'node:test'
import assert from 'node:assert/strict'
import {verdict} from '../src/verdict.mjs'
const quiet = {complete:true,effect:false}
const live = {...quiet,effect:true}
for (const [kind, attempts, expected] of [
 ['EMPTY',[], 'INCONCLUSIVE'],
 ['EMPTY',[quiet], 'REVIEW'],
 ['NO_HANDLER',[quiet,quiet], 'LIKELY_INERT'],
 ['EMPTY',[quiet,quiet], 'LIKELY_INERT'],
 ['REACHES_SINK',[quiet,quiet], 'POSSIBLE_RUNTIME_GAP'],
 ['LOCAL_ONLY',[quiet,quiet], 'REVIEW'],
 ['UNRESOLVED',[quiet,quiet], 'REVIEW'],
 ['NO_HANDLER',[live], 'EFFECT_OBSERVED'],
 ['EMPTY',[live,quiet], 'REVIEW'],
 ['EMPTY',[{...live,error:true}], 'ERROR_OBSERVED'],
 ['EMPTY',[quiet,{...quiet,ambiguous:true}], 'REVIEW'],
 ['EMPTY',[quiet,{complete:false}], 'INCONCLUSIVE']
]) test(kind+' '+expected+' '+attempts.length,()=>assert.equal(verdict(kind,attempts),expected))
