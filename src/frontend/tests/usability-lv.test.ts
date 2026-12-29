import { afterEach,describe,expect,it,vi } from "vitest";
import { isPreparationRun,preparedXesBlob,requestPreparation,preparationTable,type PreparationRun } from "../src/preparation-workspace";
import { isTransformationRun,requestTransformation,transformedXesBlob,type TransformationRun } from "../src/transformation-workspace";

// Round LV: a big prepared or relabelled log (Road Traffic Fines' training/test split was 767 MB of JSON, more than a browser
// reads as text) comes as a preview of its first cases, and its XES is asked for again, by the run's own request with
// `output=<id>`, when it is opened or downloaded.
const event=(activity:string,input_order=0)=>({case_id:"c",activity,timestamp:"2026-10-01T09:00:00Z",resource:"",lifecycle:"complete",input_order,attributes:[]});
const trace=(id:string,events:number)=>({case_id:id,attributes:[],events:Array.from({length:events},(_,i)=>event(i?"B":"A",i))});
const preview={attributes:[],traces:[trace("c1",2),trace("c2",1)]};
const output=(id:string,extra:Record<string,unknown>={})=>({id,name:id,case_count:150000,event_count:560000,activity_attribute:"concept:name",complete_activity_field:true,xes:null,xes_error:null,xes_deferred:true,preview_case_count:2,...extra});
const split={family:"LOG_UTIL",variant:"SPLIT_TRAIN_TEST",training:preview,testing:preview};
const envelope=(outputs:unknown[])=>({family:"LOG_PREPARATION",source_id:"7",result:split,outputs});
afterEach(()=>vi.unstubAllGlobals());

describe("big prepared logs come as previews",()=>{
  it("accepts a preview whose shown cases match their count, and nothing looser",()=>{
    expect(isPreparationRun(envelope([output("training"),output("testing")]))).toBe(true);
    // The preview count must name the cases the result holds, and a preview always defers its XES.
    expect(isPreparationRun(envelope([output("training",{preview_case_count:3}),output("testing")]))).toBe(false);
    expect(isPreparationRun(envelope([output("training",{xes_deferred:undefined}),output("testing")]))).toBe(false);
    expect(isPreparationRun(envelope([output("training",{xes_deferred:undefined,preview_case_count:undefined}),output("testing")]))).toBe(false);
    // A preview cannot hold more cases or events than the output has.
    expect(isPreparationRun(envelope([output("training",{case_count:1,preview_case_count:1}),output("testing")]))).toBe(false);
    expect(isPreparationRun(envelope([output("training",{event_count:2}),output("testing")]))).toBe(false);
    // A deferred XES beside a refusal is no deferral.
    expect(isPreparationRun(envelope([output("training",{xes_error:"refused"}),output("testing")]))).toBe(false);
  });
  it("shows the preview's rows and asks the run's request again for the whole log's XES",async()=>{
    const run={...envelope([output("training"),output("testing")]),data_json:"",report_json:"",request_url:"/api/log-util?variant=split_train_test&source_id=7&include_source=true"} as PreparationRun;
    expect(preparationTable(run,"training").count).toBe(3);
    const fetch=vi.fn(async(_url:string,_init:RequestInit)=>({ok:true,blob:async()=>new Blob(["<log/>"],{type:"application/xml"})}));
    vi.stubGlobal("fetch",fetch);
    const blob=await preparedXesBlob(run,run.outputs[1]);
    expect(await blob.text()).toBe("<log/>");expect(blob.type).toBe("application/xml");
    expect(fetch.mock.calls[0][0]).toBe("/api/log-util?variant=split_train_test&source_id=7&include_source=true&output=testing&gzip=true");
    expect(fetch.mock.calls[0][1].method).toBe("POST");
    // The server's refusal reads in its own words.
    vi.stubGlobal("fetch",vi.fn(async()=>({ok:false,status:400,text:async()=>'{"error":"the source log changed during preparation; run again"}'})));
    await expect(preparedXesBlob(run,run.outputs[0])).rejects.toThrow(/source log changed/);
    // An embedded XES needs no request.
    vi.stubGlobal("fetch",vi.fn(async()=>{throw new Error("no request expected");}));
    expect(await (await preparedXesBlob(run,{...run.outputs[0],xes:"<x/>",xes_deferred:undefined,preview_case_count:undefined})).text()).toBe("<x/>");
  });
  it("records the request a run was made by",async()=>{
    const fetch=vi.fn(async(_url:string,_init:RequestInit)=>({ok:true,text:async()=>JSON.stringify(envelope([output("training"),output("testing")]))}));
    vi.stubGlobal("fetch",fetch);
    const run=await requestPreparation("utilities","7",{variant:"split_train_test",train_percentage:0.8,seed:0});
    expect(run.request_url).toBe(fetch.mock.calls[0][0]);expect(run.request_url).toContain("include_source=true");
  });
});

describe("big relabelled logs come as previews",()=>{
  const label=(activity:string,input_order=0)=>({activity,timestamp:"",resource:"",lifecycle:"",input_order});
  const cases=[{index:0,case_id:"c1",event_count:2},{index:1,case_id:"c2",event_count:1},{index:2,case_id:"c3",event_count:1}];
  const rows=[{case_index:0,event_index:0,input:"A",previous:"A",output:"A_0"},{case_index:0,event_index:1,input:"B",previous:"B",output:"B"},{case_index:1,event_index:0,input:"A",previous:"A",output:"A_1"},{case_index:2,event_index:0,input:"A",previous:"A",output:"A_1"}];
  const labels=(extra:Record<string,unknown>={})=>({family:"LOG_TRANSFORMATION",source_id:"7",cases,result:{family:"LABEL_SPLITTING",variant:"contextual",log:{traces:[{case_id:"c1",events:[label("A_0"),label("B",1)]},{case_id:"c2",events:[label("A_1")]}]}},transformed_xes:null,transformed_xes_error:null,transformed_xes_deferred:true,preview_case_count:2,activity_attribute:"concept:name",complete_activity_field:true,label_rows:rows,...extra});
  it("accepts a preview of the first cases with every label row",()=>{
    expect(isTransformationRun(labels())).toBe(true);
    expect(isTransformationRun(labels({preview_case_count:3}))).toBe(false);
    expect(isTransformationRun(labels({preview_case_count:undefined}))).toBe(false);
    expect(isTransformationRun(labels({transformed_xes_deferred:undefined}))).toBe(false);
    expect(isTransformationRun(labels({label_rows:rows.slice(0,3)}))).toBe(false);
  });
  it("asks the run's request again for the relabelled XES",async()=>{
    const value=labels();
    const fetch=vi.fn(async(url:string,_init:RequestInit)=>url.includes("output=")?{ok:true,blob:async()=>new Blob(["<log/>"])}:{ok:true,status:200,text:async()=>JSON.stringify(value)});
    vi.stubGlobal("fetch",fetch);
    const run=await requestTransformation("labels","7",{label_splitting_variant:"contextual"}) as TransformationRun;
    const blob=await transformedXesBlob(run);
    expect(await blob.text()).toBe("<log/>");expect(blob.type).toBe("application/xml");
    expect(fetch.mock.calls[1][0]).toBe(`${run.request_url}&output=log&gzip=true`);
  });
});
