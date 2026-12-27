<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\GetStatus;

use Padosoft\OpenApi\Http\Answer;
use Padosoft\OpenApi\Http\Reply;
use Padosoft\OpenApi\Tests\Fixtures\Generated\Schemas\CatalogStatus;

final readonly class GetStatusReply implements Reply
{
    private function __construct(private Answer $answer) {}

    public static function ok(CatalogStatus $status): self
    {
        return new self(Answer::json(200, $status));
    }

    public function answer(): Answer
    {
        return $this->answer;
    }
}
