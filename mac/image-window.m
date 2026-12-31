// Prints how the Mac points at a file, in the two ways Finder keeps it: an alias and a bookmark, as two lines of base64.
// mac/image-window.mjs asks it for the picture behind the install window.
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
#import <Foundation/Foundation.h>
#import <CoreServices/CoreServices.h>

int main(int count, const char *words[]) {
    @autoreleasepool {
        if (count != 2) return 1;
        NSURL *file = [NSURL fileURLWithPath:@(words[1])];
        FSRef ref;
        AliasHandle alias = NULL;
        if (!CFURLGetFSRef((__bridge CFURLRef)file, &ref) || FSNewAlias(NULL, &ref, &alias) != noErr || !alias) return 1;
        NSData *old = [NSData dataWithBytes:*alias length:GetAliasSize(alias)];
        NSData *mark = [file bookmarkDataWithOptions:0 includingResourceValuesForKeys:nil relativeToURL:nil error:nil];
        if (!mark) return 1;
        printf("%s\n%s\n", [old base64EncodedStringWithOptions:0].UTF8String, [mark base64EncodedStringWithOptions:0].UTF8String);
    }
    return 0;
}
