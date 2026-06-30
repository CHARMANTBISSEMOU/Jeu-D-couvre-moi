const mammoth = require("mammoth");
const fs = require("fs");

mammoth.extractRawText({path: "C:\\Users\\EDITH-PARKERT\\Desktop\\jeu\\Decouvre-moi_150_questions.docx"})
    .then(function(result){
        const text = result.value; 
        fs.writeFileSync("extracted.txt", text);
        console.log("Done");
    })
    .catch(console.error);
