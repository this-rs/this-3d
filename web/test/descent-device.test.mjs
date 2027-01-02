import {test} from 'node:test';
import {ok,throws} from 'node:assert/strict';
import {buildDescent} from '../examples/descent/offline.mjs';

test('device-only page contains all scene assets but no relay, movie or rasterizer',()=>{
  const html=buildDescent(undefined,{gpuOnly:true});
  for(const token of ['/cdn-cgi/','<template','/nadir-frame','Vue simplifi','<video','id="software-flight"'])
    ok(!html.includes(token),token);
  for(const token of ['data:image/jpeg;base64,','failIfMajorPerformanceCaveat','fenceSync',
    '#mesure',"connect-src 'none'",'GPU local requis'])ok(html.includes(token),token);
  throws(()=>buildDescent('path',{gpuOnly:true}),/--gpu-only/);
  throws(()=>buildDescent(undefined,{gpuOnly:true,webgl:true}),/--gpu-only/);
});

test('only an explicit HTTPS preview gets the platform connection, scoped to its path',()=>{
  const previewOrigin='https://preview.test';
  const html=buildDescent(undefined,{gpuOnly:true,previewOrigin});
  ok(html.includes('content="connect-src https://preview.test/cdn-cgi/challenge-platform/"'));
  for(const token of ["connect-src 'none'",'connect-src https: ','/nadir-frame','<video'])ok(!html.includes(token),token);
  throws(()=>buildDescent(undefined,{previewOrigin}),/--gpu-only/);
  for(const value of ['http://preview.test','https://*.test','https://preview.test/path',
      'https://preview.test?q=1','https://user@preview.test','https://preview.test;','https://preview.test#bad'])
    throws(()=>buildDescent(undefined,{gpuOnly:true,previewOrigin:value}),/origin/);
});
