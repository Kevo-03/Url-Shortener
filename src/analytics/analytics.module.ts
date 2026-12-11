import { Module } from '@nestjs/common';
import { ClickRecorder } from './click-recorder.service';

@Module({
    providers: [ClickRecorder],
    exports: [ClickRecorder],
})
export class AnalyticsModule { }
